---
layout: post
title:  "Blessed are the devout, for they shall inherit the earth."
date:   2026-10-06  12:00:00 +0200
categories: demography
---

*How fertility is positively correlated with religious and conservative values around the world.*

The fertility rate is the average number of children born to a woman over her reproductive years. A population needs a fertility rate of about 2.1 children per woman to replace itself. Above 2.1, the population grows; below 2.1, it shrinks. News reports from countries around the world keep returning to the same story: fertility is falling. In Italy, Japan, and Brazil, the trend is unmistakable. Even India has recently fallen below 2.1 children per woman. The United Nations projects that the world population will reach 10.3 billion before beginning to decline.

At least, that is the conventional story. But what if we are wrong? Could population decline be temporary? Imagine that fertility keeps falling until the population reaches a core group of people who believe that having children is a duty. What would this group look like? What values would they hold? And what would the resulting future look like?

The World Values Survey offers a useful way to explore these questions. It surveys people in dozens of countries about their beliefs and values, including religion, morality, politics, and family life. Respondents are asked whether they strongly agree, agree, neither agree nor disagree, disagree, or strongly disagree with a series of statements.

I wanted to know which of these beliefs are associated with having more children. I used the 2017 to 2022 wave of the World Values Survey, which covers about 64 countries. I selected a common set of questions and excluded questions about circumstances rather than values, such as “I feel safe walking alone at night.” I then correlated the responses with the number of children that respondents reported having. To reduce the effect of age, I restricted the analysis to respondents over 45. For each country, I calculated a Spearman correlation.

I also placed each question on a liberal to conservative scale, based on the direction of its response options. For example, consider the statement “Divorce is never justifiable.” Someone who agrees with it would be classified as more conservative, while someone who disagrees would be classified as more liberal. This classification reflects my own North American perspective, so it should not be taken as a universal map of political values. A position that appears conservative in North America may not correspond neatly to the political divisions of a non-Western country.

To identify the beliefs most strongly associated with fertility, I oriented the results so that liberal positions appear to the left and conservative positions to the right. The strongest association comes from a simple question: Is having children a duty to society? That result is hardly surprising. More interesting is the pattern among the remaining questions.

Conservative views on premarital sex, abortion, homosexuality, and divorce are all positively associated with having more children. The same is true of several measures of religiosity, including frequency of prayer, the importance of God, and attendance at religious services. Even the view that men should have greater access to jobs than women when employment is scarce is positively associated with having more children.

The pattern is striking. Across countries, higher fertility is not simply associated with a belief in the importance of having children. It is also associated with a broader set of religious and socially conservative values.

![Bar chart of the social values most correlated with number of children]({{ "/images/blog_fertility/top_predictors.jpg" | prepend: site.baseurl }})

It is worth remembering that this pattern holds across multiple countries. A natural question is whether some countries show a stronger relationship between these beliefs and fertility than others.

When we rank countries by the strength of these correlations, the result is striking. The countries at the top are highly diverse, with different languages, religions, and cultural traditions. The two countries with the strongest overall correlations, for example, are the United States and Malaysia. One is predominantly English-speaking and Christian, while the other is predominantly Malay-speaking and Muslim. The top ten include countries as different as Slovakia and Tajikistan, Australia and Iran, with no obvious cultural denominator.

The countries with the weakest correlations show a somewhat different pattern. Asian countries are more common in this group, but they too represent very different cultures, including South Korea and Indonesia.

![Bar chart ranking countries by how strongly values track number of children]({{ "/images/blog_fertility/country_strength.jpg" | prepend: site.baseurl }})

All of these results raise some interesting questions. First, are we getting the demographic story wrong, and are we actually heading toward long-term population decline? Could we instead be witnessing the replacement of a largely secular and liberal population by one that is more religious and conservative? This possibility does not depend on any particular religion.

If this hypothesis is correct, we should see the population decline for some time, followed by a rebound as it becomes concentrated among more religious and conservative people. Of course, this scenario rests on several assumptions. The most obvious is whether religious and conservative parents will have children who share those characteristics. That question remains open.

Regardless of whether this hypothesis proves correct, the pattern is intriguing. It suggests that fertility may be connected to values in ways that could shape the demographic future of societies worldwide.

The code used to reproduce these analyses is available here: <https://github.com/grenaud/Fertility_in_WVS>
