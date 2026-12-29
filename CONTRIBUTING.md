# Contributing to PlotCall

Bug reports, questions, documentation fixes and code are all welcome. You do not need to be a web developer: a clear account of where a labelling session went wrong is one of the most useful things you can send.

## Ask a question or report a problem

[Open an issue](https://github.com/Geethen/PlotCall/issues). For a bug, please include:

- what you did, what you expected, and what happened instead;
- your browser and operating system;
- how labels are stored: this computer, the local server, or a Google Sheet;
- the relevant part of `plotcall.yaml`, and a screenshot if it helps.

**Issues are public.** Remove sample coordinates you cannot share, and your Sheet address. Never post an Earth Engine service-account key. If one has leaked, revoke it first, then follow [What is secret and what is not](docs/guides/secrets-and-public-values.md).

If labels seem to be missing, do not clear your browser data. Export what the app still shows, then open an issue.

## Suggest a change

For anything larger than a small fix, open an issue before writing code, so we can agree on the approach. Describe the labelling task you are trying to do, not only the feature.

## Set up

You need [`uv`](https://docs.astral.sh/uv/), and Node 20 or later for the tests that run the app's JavaScript.

```bash
git clone https://github.com/Geethen/PlotCall.git
cd PlotCall
git config core.hooksPath .githooks          # refuses commits that contain a private key
uv run python -m playwright install chromium
uv run plotcall.py                           # opens the app
```

Outside contributors should fork the repository and clone the fork.

## Run the tests

```bash
uv run --with rasterio --with scikit-learn python -m pytest
```

The browser tests take several minutes. While working, run only the file you need, for example `uv run python -m pytest tests/test_label_batches.py`. Tests that need Chromium or Node are skipped when it is missing, so check the summary for skips before relying on a pass.

If you changed a configuration file or `app/js/settings.js`, also run:

```bash
node tools/check_config.js app/plotcall.yaml examples/*.yaml app/demo/*.yaml
```

## Rules that protect the labels

A change that breaks one of these can alter what a label means without any visible error.

- **Python and JavaScript must agree.** The label cell, the image colour scaling and the archive-date lookup each exist in both languages. Change both, and keep the test that compares them.
- **Hidden means hidden.** Nothing may show the model's result, why a sample was selected, or another reader's answer before the reader has saved their own.
- **The record key is fixed:** `(campaign, batch_id, point_id, expert_id)`.
- **Existing data must stay readable.** Add new columns on the right. Do not rename or reorder the ones already there.
- **Changed evidence needs a new version.** If you change how evidence is prepared, raise its version number so that old files are not mistaken for new ones.
- **No build step for users.** `app/` must work as plain static files.

The map mode is the one part that is built. Its source is in `mapper/`, and the result in `app/map/` is committed. After changing it, use Node 24, run `npm ci`, `npm run typecheck` and `npm run build` in `mapper/`, and commit both. See the [mapper README](mapper/README.md).

## Open a pull request

1. Work on a branch and keep the pull request to one topic.
2. Add a test that fails without your change.
3. Update the guides if users will notice the difference, and add a line under **Unreleased** in the [changelog](CHANGELOG.md).
4. Say what you changed, why, and how you checked it.

The tests run automatically when a pull request touches the application, the scripts or the tests.

If you used generative AI, name the tool in the pull request. You are responsible for understanding and checking everything you submit.

## Support and decisions

PlotCall is maintained by [Geethen Singh](https://github.com/Geethen), who reviews contributions and makes the final decision on changes. Support is provided through GitHub issues as time allows, with no guaranteed response time. Fixes go into the current version only.

Please be respectful and assume good faith. The maintainer may edit, close or remove contributions that are not.

Contributions are released under the project's [MIT licence](LICENSE).
