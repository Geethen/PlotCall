# Publish the app for your labellers

You need this if you want labellers to open PlotCall from a web link instead of running it on your own computer.

## What you will end up with

- The `app/` folder published as a website, rebuilt each time you push to `main`.
- A web address to send to labellers, with a personal link for each of them.
- A clear idea of what is public.

## Read this first: the site is public

On the free GitHub plan, GitHub Pages needs a public repository. Even on a paid plan, a site made from a private repository is reachable by anyone who has the address, unless your organisation uses a special enterprise access control. So assume the site is public.

Everything in `app/` can be downloaded by anyone who has the address. That includes `app/plotcall.yaml` (with your `sheet_url` and `submit_token`) and every batch file in `app/batches/`.

**Do not publish confidential point locations.** If your points mark nests, rare species or anything vulnerable, do not put them in a public site. Use a university web server with a login, or run the app locally. See [What is secret and what is not](secrets-and-public-values.md).

## Steps

1. Complete [Set up the Google Sheet backend](google-sheet-backend.md) and put `sheet_url` and `submit_token` in `app/plotcall.yaml`. Build your batches so they are under `app/batches/`.
2. On GitHub, open your repository, then **Settings → Pages**. Under **Source** choose **GitHub Actions**. Without this the deploy fails with `Get Pages site failed`.
3. Commit and push to `main`:

   ```bash
   git add app
   git commit -m "Publish labelling app"
   git push origin main
   ```

   The workflow `.github/workflows/pages.yml` runs when a push to `main` touches `app/`.
4. Open the **Actions** tab. Click the latest run. When it finishes, the deploy step shows the site address.
5. Open the address. Check that the header shows your campaign name.
6. Send each labeller their own link. Add `?expert=` and their id from the `experts` list in `app/plotcall.yaml`:

   ```
   https://your-name.github.io/your-repo/?expert=e1
   ```

   The id in the link sets who they are, so answers are filed under the right person. Ids are permanent. Do not reuse one for someone else.

## Optional: keep the backend address out of the repository

Leave `backend` empty in `plotcall.yaml`, and store this as a GitHub secret named `LABEL_APP_CONFIG_JS`. Its values win over the YAML:

```js
window.LABEL_APP_CONFIG = { sheetUrl: 'https://script.google.com/…/exec', submitToken: '…' };
```

1. Go to **Settings → Secrets and variables → Actions**.
2. Click **New repository secret**. Name it `LABEL_APP_CONFIG_JS`. Paste the text above with your own values.
3. Push again. The workflow replaces `app/config.js` with it when it deploys.

This keeps the address out of the repository history. It does not hide it from visitors, because the live site still serves the file. Repositories made from a template, and forks, do not inherit secrets. Add it again in each new repository.

## Other places to host it

`app/` is plain files. Any static web server will do, such as university web space or a lab server. Copy the contents of `app/` to the web root. Make sure the address uses https. A server with a login is the right choice for sensitive points.

## What to avoid

- **Do not put sensitive coordinates in `app/batches/` on a public site.** Anyone with the address can download them.
- **Do not assume a private repository makes the site private.** Pages sites are public by default.
- **Do not put a private key in `plotcall.yaml`, `config.js` or anywhere in `app/`.** The whole folder is public.
- **Do not forget to set Source to GitHub Actions.** The deploy then fails.
- **Do not expect `LABEL_APP_CONFIG_JS` to hide anything from visitors.** It only keeps it out of git.
- **Do not hand two people the same `?expert=` link.** Their answers would be filed as one person.

## Check it worked

1. The Actions run shows a green tick.
2. The site opens and the header shows your campaign name.
3. Open `<sheetUrl>?action=ping` from your config. It returns JSON.
4. Open a personal link. The expert drop-down shows the right person. Label one point and look for a new row in the Sheet.

## Something went wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| Deploy fails with `Get Pages site failed` | Pages source not set | **Settings → Pages → Source: GitHub Actions**, then re-run |
| Workflow did not start | Push did not touch `app/`, or was not on `main` | Change a file in `app/` and push to `main` |
| Pages option unavailable | Free plan with a private repository | Make the repository public, or use another host. Think about the sensitive-points warning first |
| Site shows old settings or batches | Cached copy in the browser | The settings are never cached, but the rest can be: hard-refresh (Ctrl+Shift+R) if anything looks stale |
| Labels are not saved to the Sheet | `sheet_url` empty, or token mismatch | Check `plotcall.yaml` and the token in the Apps Script editor |
| Template or fork deploys with no config | Secrets are not inherited | Add `LABEL_APP_CONFIG_JS` in the new repository, or put the address in `plotcall.yaml` |
| Answers filed under the wrong person | Wrong or missing `?expert=` | Send the correct personal link |

Back to the [README](../../README.md) · [All guides](README.md)
