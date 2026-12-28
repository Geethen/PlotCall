/**
 * Deployment override. LEAVE THIS EMPTY unless you deploy with the
 * LABEL_APP_CONFIG_JS repository secret: a campaign is configured in
 * plotcall.yaml, beside this file (or with the setup page, setup.html).
 *
 * Anything set here WINS over plotcall.yaml, so a value left behind here makes
 * the matching line of the YAML do nothing. The keys are the flat names from
 * before the YAML existed: sheetUrl, submitToken, campaign, title, heading,
 * experts, manifest, cribsheetUrl, pointZoom, eeAuthMode, eeTokenUrl,
 * eeProject, eeClientId.
 *
 * Every browser that opens the app downloads this file and the YAML. Neither may
 * ever hold an Earth Engine private key: docs/guides/secrets-and-public-values.md.
 */
window.LABEL_APP_CONFIG = {};
