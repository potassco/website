---
layout: system
title: asprilo
summary: Robotic intra-logistics with ASP.
state: experimental
date: "2018-02-20"
permalink: "/labs/asprilo/"
asprilourl: https://asprilo.github.io
---

## What is _asprilo_?

**asprilo** is an benchmarking framework to study typical scenarios in intra-logistics and warehouse
automation with multiple mobile robots. It offers a concise specification of this problem domain
accompanied by a set of tools to generate benchmark instances, verify plans, as well as visualize
both instances and plans. Due to the diverse and complex nature of this domain, asprilo offers an
ideal test bed not only for modern industrial scenarios but complex dynamic problems in
general. Although, the implementation of asprilo relies on [answer set programming
(ASP)](https://en.wikipedia.org/wiki/Answer_set_programming) and Python, it also supports any other
approach that complies with its fact-based I/O interface.

|                                "Full Warehouse Domain" (A-Domain)                                |                                "Movement-Only Domain" (M-Domain)                                 |
| :----------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------: |
| [![Full Warehouse Domain video](/assets/images/videos/ifYKHIvdnjw.jpg)](https://www.youtube.com/watch?v=ifYKHIvdnjw) | [![Movement-Only Domain video](/assets/images/videos/GHRwpWzL0j8.jpg)](https://www.youtube.com/watch?v=GHRwpWzL0j8) |

(_Click images to watch the videos on YouTube_)

## Documentation

A detailed documentation of asprilo's problem domain and key components can be found at <https://docs.potassco.org/asprilo>.

## Development

The source code of the project is available at <https://github.com/potassco/asprilo>

## Publications

- Gebser, M., Obermeier, P., Otto, T., Schaub, T., Sabuncu, O., Nguyen, V., & Son, T. C. (2018). [Experimenting with robotic intra-logistics domains]({{ site.publicationurl }}//#DBLP:journals/corr/abs-1804-10247). _CoRR_, abs/1804.10247. [[Experiments]({{ page.asprilourl }}/experiments/#evaluation-2018-02)]
- Gebser, M., Obermeier, P., Otto, T., Schaub, T., Sabuncu, O., Nguyen, V., & Son, T. C. (2018). [Experimenting with robotic intra-logistics domains]({{ site.publicationurl }}//#DBLP:journals/tplp/GebserOOS18). _TPLP_, 18(3-4), 502–519. [[Experiments]({{ page.asprilourl }}/experiments/#evaluation-2018-02)]
- Nguyen, V., Obermeier, P., Son, T. C., Schaub, T., & Yeoh, W. (2017). [Generalized Target Assignment and Path Finding Using Answer Set Programming]({{ site.publicationurl }}//#DBLP:conf/ijcai/NguyenOSS017). In _IJCAI_ (pp. 1216–1223). ijcai.org.
