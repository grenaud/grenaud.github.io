#!/usr/bin/env python3
"""Collect live electricity data for the Quebec grid page (/hydroquebec/).

Standard library only. Run by .github/workflows/hydroquebec.yml:

    python3 -I update.py --previous DIR --output DIR

Reads latest.json / history.json from --previous (if present) and writes new ones
to --output. Every source is fetched on its own: if one fails, its previous values
are kept with their original time stamp, so the page can show how old they are.
Exits non-zero only if every source failed.

Conventions
  * All times are UTC, ISO 8601, and mark the START of the interval.
  * All flows are MW, POSITIVE = EXPORT FROM QUEBEC.
  * A missing value is null. It is never turned into 0.

Raw signs, converted here
  NYISO  "SCH - HQ*"   + = into New York         -> kept
  ISO-NE Actual        + = out of New England    -> negated
  IESO   Actual Flow   + = out of Ontario        -> negated
  NB     QUEBEC        + = out of New Brunswick  -> negated
"""
import argparse
import csv
import gzip
import io
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

# Sources that must not be collected or published. Any key of SOURCES can be listed.
# nbpower: its terms (https://www.nbpower.com/en/terms-of-use) do not allow republishing
# without written permission. Remove it from the set only once you have that permission.
WITHHELD = {"nbpower"}

NOTICE = ("Valeurs tirées de\u00a0: données ouvertes d’Hydro-Québec (CC BY-NC 4.0, "
          "https://creativecommons.org/licenses/by-nc/4.0/deed.fr, adaptées); NYISO; ISO New England; SIERE. "
          "© Société indépendante d’exploitation du réseau d’électricité, 2004-2026. Tous droits réservés. Ces "
          "informations sont assujetties aux Conditions d'utilisation énoncées dans le site Internet de la SIERE "
          "(www.ieso.ca/francais). Aucun de ces organismes ne cautionne ces données. Usage non commercial.")

HISTORY_DAYS = 30

UTC = timezone.utc
EASTERN = ZoneInfo("America/Toronto")
ATLANTIC = ZoneInfo("America/Moncton")
EST = timezone(timedelta(hours=-5))  # IESO reports use EST all year
UA = "Mozilla/5.0 (compatible; grid-map/1.0)"

HQ_JSON = "https://www.hydroquebec.com/data/documents-donnees/donnees-ouvertes/json/{}.json"
HQ_GHG = ("https://donnees.hydroquebec.com/api/explore/v2.1/catalog/datasets/"
          "estimation-emissions-directes-ges/records?limit=5&order_by=date%20desc"
          "&where=quebec_consommation_sources_total%3E0")
NYISO = "https://mis.nyiso.com/public/csv/ExternalLimitsFlows/{:%Y%m%d}ExternalLimitsFlows.csv"
ISONE = "https://www.iso-ne.com/ws/wsclient"
IESO = "https://reports-public.ieso.ca/public/IntertieScheduleFlow/PUB_IntertieScheduleFlow{}.xml"
NB = "https://tso.nbpower.com/Public/en/SystemInformation_realtime.asp"

# "SCH - HQ_IMPORT_EXPORT" is already inside "SCH - HQ - NY": never add it.
# Cedars and CHPE are not inside it: they must be added.
NYISO_LINES = {"SCH - HQ - NY": "chateauguay", "SCH - HQ_CEDARS": "cedars", "SCH - HQ_CHPE": "chpe"}
ISONE_LINES = {"4012": "massachusetts", "4013": "vermont", "4018": "maine"}
IESO_TIES = 9  # Quebec zones ("PQ.*") in the report; fewer means that something is missing
IESO_NS = "{http://www.theIMO.com/schema}"

PRODUCTION = {"total": "total", "hydro": "hydraulique", "wind": "eolien", "solar": "solaire",
              "thermal": "thermique", "other": "autres"}
FLOW_KEYS = ["ontario", "new_york", "chpe", "vermont", "massachusetts", "maine", "new_brunswick"]
HISTORY_KEYS = list(PRODUCTION) + ["demand"] + FLOW_KEYS


# ------------------------------------------------------------------ helpers
def http_get(url, tries=3, timeout=40):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = r.read(20_000_000)
            # Hydro-Quebec's portal sends gzip even when it was not asked for.
            return gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body
        except urllib.error.HTTPError as e:
            if e.code < 500 or i == tries - 1:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if i == tries - 1:
                raise
        time.sleep(3 * (i + 1))


def num(x, limit=1e5):
    """float, or None if missing, blank, not a number or absurd. A real 0 stays 0."""
    if x is None or isinstance(x, bool):
        return None
    try:
        v = float(str(x).strip().replace(",", ""))
    except ValueError:
        return None
    return v if abs(v) < limit else None  # False for NaN too


def neg(v):
    return None if v is None else 0.0 - v


def total(values):
    """Sum, or None if any part is missing."""
    values = list(values)
    return None if not values or any(v is None for v in values) else sum(values)


def iso(t):
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def hour_of(t):
    return t.astimezone(UTC).replace(minute=0, second=0, microsecond=0)


def localize(naive, tz, hourly_stamps=False):
    """UTC times for time-ordered local stamps without offset. In the repeated fall
    hour the stamps jump back (01:55 -> 01:00); from there on use the second pass.
    Hourly stamps do not jump back but repeat (01:30, 01:30)."""
    out, prev, fold = [], None, 0
    for t in naive:
        if prev is not None and (t < prev or hourly_stamps and t == prev):
            fold = 1
        prev = t
        out.append(t.replace(tzinfo=tz, fold=fold).astimezone(UTC))
    return out


def hourly(points, now, per_hour):
    """{hour: mean} for finished hours with at least 80% of their samples."""
    buckets = {}
    for t, v in points:
        if v is not None:
            buckets.setdefault(hour_of(t), []).append(v)
    return {h: round(sum(v) / len(v), 1) for h, v in buckets.items()
            if len(v) >= 0.8 * per_hour and h + timedelta(hours=1) <= now}


def newest(points, now):
    """Last (time, value) that has a value and is not in the future."""
    good = [(t, v) for t, v in points if v is not None and t <= now + timedelta(minutes=10)]
    return max(good, key=lambda p: p[0]) if good else None


# ------------------------------------------------------------------ sources
# Each returns (blocks for latest.json, {history key: {hour: MW}}).
def hq_rows(name, hourly_stamps=False):
    details = json.loads(http_get(HQ_JSON.format(name)))["details"]
    naive = [datetime.fromisoformat(d["date"]) for d in details]
    return list(zip(localize(naive, EASTERN, hourly_stamps), (d.get("valeurs") or {} for d in details)))


def production(now, _hist):
    """Hourly, stamped at the middle of the hour. Hours to come are listed with total 0.
    Thermal output arrives about six hours late, so its last value is kept separately."""
    hist = {k: {} for k in PRODUCTION}
    last = thermal = None
    for t, v in hq_rows("production", hourly_stamps=True):
        values = {k: num(v.get(raw)) for k, raw in PRODUCTION.items()}
        if not values["total"] or values["total"] < 3000 or t > now:
            continue
        h = hour_of(t)
        for k, x in values.items():
            if x is not None:
                hist[k][h] = x
        last = {"utc": iso(h), **values}
        if values["thermal"] is not None:
            thermal = {"utc": iso(h), "mw": values["thermal"]}
    if last is None:
        raise ValueError("no production values")
    return {"production": last, "thermal": thermal}, hist


def demand(now, _hist):
    points = []
    for t, v in hq_rows("demande"):
        x = num(v.get("demandeTotal"))
        points.append((t, x if x and x > 3000 else None))
    last = newest(points, now)
    if last is None:
        raise ValueError("no demand values")
    return {"demand": {"utc": iso(last[0]), "mw": last[1]}}, {"demand": hourly(points, now, 4)}


def emissions(_now, _hist):
    """Hydro-Quebec's own estimate: direct emissions of electricity used, imports included."""
    for r in json.loads(http_get(HQ_GHG))["results"]:
        kg = num(r.get("quebec_estimation_consommation_ges_total"), 1e9)
        mwh = num(r.get("quebec_consommation_sources_total"))
        if kg is not None and mwh and mwh > 3000:
            t = datetime.fromisoformat(r["date"])
            return {"emissions": {"utc": iso(t), "g_per_kwh": round(kg / mwh, 3)}}, {}
    raise ValueError("no emission values")


def days_needed(now, hist, keys, tz):
    """Today, plus yesterday while its hours are not all in the history yet."""
    today = now.astimezone(tz).date()
    midnight = datetime(today.year, today.month, today.day, tzinfo=tz).astimezone(UTC)
    complete = all(midnight - timedelta(hours=i) in hist.get(k, {}) for k in keys for i in range(1, 25))
    return [today] if complete else [today - timedelta(days=1), today]


def parse_nyiso(text):
    """{line: [(utc, MW, export limit, import limit)]} for one daily file."""
    raw = {k: [] for k in NYISO_LINES}
    for r in csv.DictReader(io.StringIO(text)):
        name = (r.get("Interface Name") or "").strip()
        if name in raw:
            try:
                t = datetime.strptime(r["Timestamp"].strip(), "%m/%d/%Y %H:%M")
            except (KeyError, ValueError, AttributeError):
                continue
            raw[name].append((t, num(r.get("Flow (MWH)")), num(r.get("Positive Limit (MWH)")),
                              num(r.get("Negative Limit (MWH)"))))
    return {NYISO_LINES[n]: [(t, *row[1:]) for t, row in zip(localize([x[0] for x in rows], EASTERN), rows)]
            for n, rows in raw.items()}


def nyiso(now, hist):
    """5-minute schedules. Around midnight today's file may not exist yet (404)."""
    days = days_needed(now, hist, ("new_york", "chpe"), EASTERN)
    series = {k: [] for k in NYISO_LINES.values()}

    def load(day):
        try:
            for k, rows in parse_nyiso(http_get(NYISO.format(day)).decode("latin-1")).items():
                series[k] += rows
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
    for day in days:
        load(day)
    if not all(series.values()) and len(days) == 1:
        load(days[0] - timedelta(days=1))
    last = {}
    for k, rows in series.items():
        good = [r for r in rows if r[1] is not None and r[0] <= now + timedelta(minutes=10)]
        if good:
            last[k] = max(good, key=lambda r: r[0])
    latest = {}
    if "chateauguay" in last and "cedars" in last:
        main = [last["chateauguay"], last["cedars"]]
        latest["new_york"] = {"utc": iso(min(x[0] for x in main)), "kind": "scheduled", "mw": total(x[1] for x in main),
                              "parts": {"chateauguay": main[0][1], "cedars": main[1][1]}}
    if "chpe" in last:
        c = last["chpe"]
        latest["chpe"] = {"utc": iso(c[0]), "kind": "scheduled", "mw": c[1],
                          "unavailable": c[1] == 0 and c[2] == 0 and c[3] == 0}
    if not latest:
        raise ValueError("no values")
    by_hour = {k: hourly([(r[0], r[1]) for r in rows], now, 12) for k, rows in series.items()}
    both = {h: round(v + by_hour["cedars"][h], 1) for h, v in by_hour["chateauguay"].items() if h in by_hour["cedars"]}
    return {"ties": latest}, {"new_york": both, "chpe": by_hour["chpe"]}


def isone(now, hist):
    """5-minute metered flows from the endpoint behind ISO-NE's public chart."""
    series = {k: [] for k in ISONE_LINES}

    def load(day):
        q = {"_nstmp_requestType": "externalflow", "_nstmp_startDate": f"{day:%m/%d/%Y}",
             "_nstmp_endDate": f"{day:%m/%d/%Y}", "_nstmp_twodays": "false"}
        q.update({f"_nstmp_zone{i}": z for i, z in enumerate(ISONE_LINES)})
        payload = json.loads(http_get(ISONE + "?" + urllib.parse.urlencode(q)))
        data = (payload[0].get("data") or {}) if payload else {}
        for z in ISONE_LINES:
            series[z] += [(datetime.fromisoformat(r["BeginDate"]), neg(num(r.get("Actual"))))
                          for r in data.get(z) or []]
    days = days_needed(now, hist, tuple(ISONE_LINES.values()), EASTERN)
    for day in days:
        load(day)
    if not all(series.values()) and len(days) == 1:
        load(days[0] - timedelta(days=1))
    latest = {}
    for z, name in ISONE_LINES.items():
        last = newest(series[z], now)
        if last:
            latest[name] = {"utc": iso(last[0]), "kind": "metered", "mw": round(last[1], 1)}
    if not latest:
        raise ValueError("no values")
    return {"ties": latest}, {n: hourly(series[z], now, 12) for z, n in ISONE_LINES.items()}


def parse_ieso(xml):
    """{utc: {zone: MW or None}}. Hour 1 is 00:00-01:00 EST; the file's own date is used."""
    root = ET.fromstring(xml)
    day = datetime.strptime(root.find(f".//{IESO_NS}Date").text.strip(), "%Y-%m-%d").replace(tzinfo=EST)
    out, zones = {}, set()
    for z in root.iter(IESO_NS + "IntertieZone"):
        name = (z.findtext(IESO_NS + "IntertieZoneName") or "").strip()
        if name.startswith("PQ."):
            zones.add(name)
            for a in z.iter(IESO_NS + "Actual"):
                t = day + timedelta(hours=int(a.findtext(IESO_NS + "Hour")) - 1,
                                    minutes=5 * (int(a.findtext(IESO_NS + "Interval")) - 1))
                out.setdefault(t.astimezone(UTC), {})[name] = neg(num(a.findtext(IESO_NS + "Flow")))
    return {t: {z: v.get(z) for z in sorted(zones)} for t, v in out.items()}


def ieso(now, hist):
    """5-minute metered flows, published once an hour."""
    rows = parse_ieso(http_get(IESO.format("")))
    days = days_needed(now, hist, ("ontario",), EST)
    if len(days) == 2:
        try:
            rows = {**parse_ieso(http_get(IESO.format(f"_{days[0]:%Y%m%d}"))), **rows}
        except urllib.error.HTTPError:
            pass  # only the history is affected
    # Every tie must be there: a partial sum would look like a real total.
    points = [(t, total(v.values()) if len(v) >= IESO_TIES else None) for t, v in sorted(rows.items())]
    last = newest(points, now)
    if last is None:
        raise ValueError("no complete interval")
    return ({"ties": {"ontario": {"utc": iso(last[0]), "kind": "metered", "mw": round(last[1], 1),
                                  "parts": rows[last[0]]}}},
            {"ontario": hourly(points, now, 12)})


def nb_power(now, _hist):
    """Net scheduled interchange, no history available."""
    html = http_get(NB).decode("latin-1")
    m = re.search(r'id="nsi-quebec"[^>]*>([^<]*)<', html)
    d = re.search(r"([A-Z][a-z]{2} \d{1,2}, \d{4} \d{1,2}:\d{2}:\d{2}) Atlantic", html)
    v = neg(num(m.group(1))) if m else None
    if v is None or not d:
        raise ValueError("page layout changed")
    t = datetime.strptime(d.group(1), "%b %d, %Y %H:%M:%S")
    t = min((t.replace(tzinfo=ATLANTIC, fold=f).astimezone(UTC) for f in (0, 1)), key=lambda x: abs(now - x))
    return ({"ties": {"new_brunswick": {"utc": iso(t), "kind": "scheduled", "mw": v}}},
            {"new_brunswick": {hour_of(t): v}})


SOURCES = {"hydroquebec_production": production, "hydroquebec_demand": demand,
           "hydroquebec_emissions": emissions, "nyiso": nyiso, "isone": isone, "ieso": ieso, "nbpower": nb_power}
TIES = {"nyiso": ["new_york", "chpe"], "isone": list(ISONE_LINES.values()), "ieso": ["ontario"],
        "nbpower": ["new_brunswick"]}


# ------------------------------------------------------------------ files
def read_json(path):
    try:
        data = json.loads(path.read_text("utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def load_history(data):
    hist = {k: {} for k in HISTORY_KEYS}
    hours = [datetime.fromisoformat(t) for t in data.get("utc", [])]
    for k in HISTORY_KEYS:
        for h, v in zip(hours, data.get(k, [])):
            if v is not None:
                hist[k][h] = v
    return hist


def dump_history(hist, now):
    """Columns on a complete hourly axis, so a gap in the data is a null."""
    used = [h for col in hist.values() for h in col]
    if not used:
        return {"utc": [], **{k: [] for k in HISTORY_KEYS}}
    start, end = max(min(used), hour_of(now) - timedelta(days=HISTORY_DAYS)), max(used)
    hours = [start + timedelta(hours=i) for i in range(int((end - start).total_seconds() // 3600) + 1)]
    return {"utc": [iso(h) for h in hours], **{k: [hist[k].get(h) for h in hours] for k in HISTORY_KEYS}}


def collect(previous, old_history, now, sources=None):
    sources = sources or {k: f for k, f in SOURCES.items() if k not in WITHHELD}
    withheld = [t for s in sorted(WITHHELD) for t in TIES.get(s, [])]
    latest = {"schema": 1, "notice": NOTICE, "generated_at": iso(now), "withheld": withheld, "sources": {},
              "ties": {k: v for k, v in (previous.get("ties") or {}).items() if k not in withheld}}
    for k in ("production", "thermal", "demand", "emissions"):
        latest[k] = previous.get(k)
    hist = load_history(old_history)
    for k in withheld:
        hist[k].clear()
    failed = 0
    for name, fetch in sources.items():
        before = (previous.get("sources") or {}).get(name) or {}
        try:
            blocks, series = fetch(now, hist)
        except Exception as e:  # one dead feed must not stop the others
            failed += 1
            print(f"{name}: FAILED {type(e).__name__}: {e}", file=sys.stderr)
            latest["sources"][name] = {"ok": False, "last_ok": before.get("last_ok")}
            continue
        latest["ties"].update(blocks.pop("ties", {}))
        latest.update(blocks)
        for k, col in series.items():
            hist[k].update(col)
        latest["sources"][name] = {"ok": True, "last_ok": iso(now)}
        print(f"{name}: ok")
    return latest, {"notice": NOTICE, **dump_history(hist, now)}, failed == len(sources)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--previous", type=pathlib.Path, required=True)
    ap.add_argument("--output", type=pathlib.Path, required=True)
    a = ap.parse_args()
    latest, history, all_failed = collect(read_json(a.previous / "latest.json"),
                                          read_json(a.previous / "history.json"), datetime.now(UTC))
    if all_failed:
        sys.exit("every source failed; nothing written")
    a.output.mkdir(parents=True, exist_ok=True)
    for name, data in (("latest.json", latest), ("history.json", history)):
        (a.output / name).write_text(json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n", "utf-8")


if __name__ == "__main__":
    main()
