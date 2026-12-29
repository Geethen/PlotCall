---
title: 'PlotCall: blind, pixel-exact visual interpretation of land cover in the browser'
tags:
  - remote sensing
  - land cover
  - reference data
  - visual interpretation
  - accuracy assessment
  - Sentinel-2
  - JavaScript
  - Python
authors:
  - name: Geethen Singh
    # TODO: orcid: 0000-0000-0000-0000
    corresponding: true
    affiliation: 1
affiliations:
  - name: "TODO: affiliation, country"
    index: 1
date: 29 December 2026
bibliography: paper.bib
---

# Summary

Maps of land cover, and of how it changes, are usually made by computer models from satellite images. To find out how good such a map is, or how much land has really changed, people look at imagery of a sample of places and record what they see. These records are called reference labels.

PlotCall is a browser application for collecting them. It shows an interpreter one place at a time, outlines the exact 10 m Sentinel-2 grid cell to be judged, and gathers the evidence around it: dated high-resolution imagery, a yearly strip of Sentinel-2 images, and charts of how the cell's reflectance changed. The interpreter chooses a class for one date or two, states a confidence, and moves on. The model's prediction and other interpreters' answers stay hidden until the interpreter has saved their own.

A campaign's classes, dates, evidence and interpreters are set in one file, which can be edited through a form. Python tools prepare the samples beforehand and summarise the labels afterwards. A second mode lets users draw corrections on a classified map to produce training data for the next version of a model.

# Statement of need

Good practice for map accuracy and area estimation rests on a probability sample whose reference labels are better than the map being assessed [@olofsson:2014; @stehman:2019]. Those labels are often made by people viewing imagery, and people disagree. When seven analysts labelled the same 300 pixels, differences between them contributed between 25% and 76% of the total variance of the area estimates, depending on the class [@stehman:2022]. Ignoring interpreter error can make standard errors too small by a factor of up to 2.3 [@mcroberts:2018]. Operational programmes therefore have some samples interpreted twice and track consistency over time [@pengra:2020].

Three details of the labelling interface affect whether such measurements can be trusted:

- **What is being labelled.** A square centred on a sample point can straddle four Sentinel-2 pixels and match none of them. The interpreter then judges a different piece of ground from the one the model saw.
- **What the interpreter already knows.** An interpreter who has seen the map's class, or another person's answer, no longer provides an independent observation.
- **What is recorded.** Disagreement can only be studied if each interpreter's answer, confidence and "cannot interpret" decisions are kept separately.

PlotCall is for researchers and monitoring teams who produce or validate land-cover maps, especially small groups that need several interpreters to work consistently but do not want to run a server. Interpreters need only a browser. The setup guides assume familiarity with R or the Google Earth Engine Code Editor rather than web development.

# State of the field

Several tools support visual interpretation. Collect Earth [@bey:2016] works through desktop software, and Collect Earth Online [@saah:2019] is a cloud-based, open-source platform for many simultaneous users, with Google Earth Engine widgets [@gorelick:2017]. CLOOPSy [@devecchi:2017] crowdsources land-cover observations for Copernicus mapping. LACO-Wiki [@see:2017] is an online portal that takes a user from an uploaded map through sampling and interpretation to an accuracy report. TimeSync [@cohen:2010] is designed for interpreting Landsat time series, and the EO Time Series Viewer [@jakimow:2020] labels multi-sensor time series in QGIS. ViitGEE [@akturk:2025] and the Visual Interpretation Toolkit [@zhao:2025] run inside Google Earth Engine and need no installation. AcATaMa [@llano:2026a] brings sampling design, response design and area estimation together in QGIS. ThRasE [@llano:2026b], also a QGIS plugin, supports the manual correction of thematic maps.

PlotCall covers less of the workflow than some of these. It does not draw the sample or compute area estimates, and AcATaMa or LACO-Wiki is a better choice when one tool should do everything. PlotCall concentrates on the interpretation step, and treats the labelled cell, the hiding of information and the separation of interpreters as fixed properties of the software rather than as instructions to the people using it.

PlotCall was written as a new tool rather than an extension of an existing one because these properties shape the whole design. They determine how samples are prepared, when each part of the interface may appear, and what identifies a record. The other requirement was that a campaign should run from static files, with no server or user accounts to maintain, which is a different foundation from that of a hosted platform or a desktop GIS plugin. The map mode also differs in purpose from ThRasE: corrections do not edit the map, but become a table of labelled cells for retraining the model that made it.

# Software design

PlotCall separates preparation, interpretation and reporting (\autoref{fig:view}). Python scripts divide sample points into batches and assign interpreters. `app/` is a folder of static files that any web host can serve. A reporting script then reads the collected labels.

![The interpretation view. The yellow square is the Sentinel-2 cell being classified, and the white square is a 100 m scale guide. One Sentinel-2 image per year runs along the bottom, and the panel on the right records the interpreter's decision. Basemap: Esri World Imagery.\label{fig:view}](interpretation-view.jpg)

**One definition of the cell.** When labelling points, a sample point serves only as the address of a pixel. It is projected to its UTM zone and snapped to the 10 m Sentinel-2 grid, and that cell is what the interface outlines for the interpreter. Annual spectral values are read on the same grid. The definition exists in Python, for preparation, and in JavaScript, for points opened directly in the browser. Because a mismatch would silently change what a label means, the tests run the application's own JavaScript against the Python version. The colour scaling of the image strip is checked in the same way. Map correction uses the AlphaEarth grid instead, which differs in south-west Norway and Svalbard.

**Hiding as a rule of the interface.** The fields that hold a model's prediction, or the reason a sample was selected, appear only after the interpreter has saved. Any other column is hidden in the same way unless its name marks it as context, because the software cannot tell a site description from a prediction. In samples assigned to two people, the second is told that another interpretation exists, but not what it says. Calibration batches can give feedback after each sample, for teaching, or only at the end, for qualification. Audit batches, which re-examine existing labels, permanently keep the interpreter's first answer alongside any later revision. In ordinary batches a changed answer replaces the first, a simpler rule whose cost is documented: labels must be exported before any review that might change them.

**Evidence prepared in advance.** Computing satellite evidence on demand is flexible, but it is slow, needs an account, and can change during a campaign. PlotCall can instead prepare the image strip and time series once and store them with the batch. Every interpreter then sees the same evidence, and no Earth Engine sign-in is needed. The price is a preparation step and larger files. Live Earth Engine layers remain available as an option.

**No server to maintain.** Labels are saved in the browser first and queued until they are delivered, so a lost connection does not lose work. They can be collected as files, by a small local server, or in a Google Sheet through a supplied script. Each record is identified by campaign, batch, sample and interpreter, so sending a label again updates it without overwriting anyone else's. The trade-off is privacy: a published site exposes its sample coordinates to anyone with the address, and the documentation says so prominently.

**Two modes kept apart.** Labels drawn where a map looks wrong are useful for training but are not a random sample, so they cannot support estimates of accuracy or area. PlotCall therefore makes map correction a separate mode with its own output. This mode can also use AlphaEarth satellite embeddings [@brown:2025] to find similar cells or train a small classifier in the browser. The exported table records which drawn shape each cell came from, so that training and test data can be split by shape.

The reporting script summarises the labels returned, agreement between interpreters, and results by sampling channel. It counts "cannot interpret" as an answer, so that a sample one person could label and another could not is reported as a disagreement rather than dropped. Unit and browser tests run automatically on changes to the application, and also execute the Python retraining code printed in the guide.

# Research impact statement

<!-- TODO (author): JOSS requires specific, verifiable evidence of research use and does not accept
     statements about future use. Replace the bracketed text; delete anything that is not true. -->

PlotCall was extracted from a tool built for a land-cover change labelling campaign, and has continued to take fixes from that campaign's use. **[TODO: name the project and funder; give the number of interpreters, samples and labels, and the dates; cite any paper, preprint, report or dataset that uses the labels; name any group outside the project that has used PlotCall.]**

The repository includes a public demonstration that runs without an account or installation, example configurations for one-date labelling, change labelling and map correction, and step-by-step guides, so that others can assess and reuse the software.

# AI usage disclosure

<!-- TODO (author): this must be complete and accurate. It was drafted from the commit history,
     which may not show every tool or use. Only the author can confirm the final sentence. -->

Generative AI was used in developing this software and in writing this paper. Claude models (Opus 5, Opus 5.6 and Sonnet 5; Anthropic), used through Claude Code, assisted with application code, tests and documentation; commits made with this assistance name the model as co-author. **[TODO: add any other AI tools used, and any AI-assisted work not marked in the commits.]** Claude Opus 5.6 drafted the text of this paper from the repository and assisted with the literature search. **[TODO: confirm before submission: The author made the core design decisions, and reviewed, edited and validated all AI-assisted code and text.]**

# Acknowledgements

**[TODO: funding source and grant number, and whether the funder had any role in the work; interpreters and others who contributed; a statement of any conflicts of interest.]**

# References
