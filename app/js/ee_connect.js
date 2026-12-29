// Connecting to Earth Engine: service account or the reader's own sign-in.
//
// A classic script: its names are shared with the other files in app/js/.
// The order is set in label_app.html.

// ════════════════════════════════════════════════════════════════════════════
// Earth Engine — optional, and the app never waits on it
//
// WHAT THE FIRST VERSION GOT WRONG, ALL THREE READ OFF THE SDK ITSELF
// -------------------------------------------------------------------
// 1. `ee.data.setProject` DOES NOT EXIST. Grep the build: there is no such
//    export. The Cloud project is the SIXTH argument to `ee.initialize`
//    (`ee.initialize(baseurl, tileurl, onOk, onErr, xsrfToken, project)`), and
//    without it every call fails for any account that is not on the old
//    project-less path.
// 2. THE SCOPES WERE TOO BROAD. The SDK's defaults are earthengine +
//    cloud-platform + full drive, and passing extra scopes does not replace
//    them -- `setAuthToken`/`authenticateViaOauth` take a *suppressDefaultScopes*
//    flag as their last argument, and only that switches the defaults off. We
//    ask for `earthengine` alone. This follows GeoLibre, which drops
//    cloud-platform for the same reason: it is a broad scope that drags the app
//    into Google's restricted-scope verification for capabilities this page
//    never uses (no Cloud Storage, no BigQuery, no asset management).
// 3. HAND-ROLLING THE TOKEN CLIENT WAS UNNECESSARY. The SDK loads Google
//    Identity Services itself and `ee.data.authenticateViaOauth` already does
//    silent-refresh-then-popup -- read the build: with no `onImmediateFailed`
//    it substitutes `authenticateViaPopup(success, error)` itself. Fewer moving
//    parts, and token refresh comes with it.
// 4. IT ASKED THE WRONG PERSON FOR THE WRONG THING. Everything lived in
//    config.js, so the panel's whole answer to a labeller was "edit a file you
//    do not have". Split by who knows what: the *project* is theirs and is a
//    box in the panel; the *client id* is the deployment's, is made once, and
//    the panel now walks you through making it. See `eeLoadSaved`.
//
// The panel stays optional: these are auxiliary priors whose errors are
// independent of the model being corrected, not the imagery anyone labels from.
// ════════════════════════════════════════════════════════════════════════════
const EE_SDK = 'https://cdn.jsdelivr.net/npm/@google/earthengine@1.7.41/build/ee_api_js.js';

//: Minimal and deliberate. See note 2 above before adding to this list.
const EE_SCOPES = ['https://www.googleapis.com/auth/earthengine'];

//: Re-ask before the hour is up. `authenticateViaOauth` tries a silent refresh
//: first, so a signed-in user normally never sees a second consent popup.
const EE_REFRESH_MS = 50 * 60 * 1000;

const EE = { ready: false, loading: false, timer: null, mode: null };

// ════════════════════════════════════════════════════════════════════════════
// The campaign's own Earth Engine account
//
// WHY THE KEY IS NOT IN THIS PAGE, AND COULD NOT BE
// ------------------------------------------------
// Asking every interpreter to sign in to Google is a step in front of the work
// that most of them cannot complete: it needs a Cloud project, an Earth Engine
// registration on their own account, and a popup that a managed browser may
// simply eat. The fix is a service account for the campaign -- but a service
// account is a private key, and this page is a static file anyone can read.
//
// The SDK does not leave that to judgement. `ee.data.authenticateViaPrivateKey`
// opens with, verbatim from build/ee_api_js.js:
//
//     if ("window" in t) throw Error("Use of private key authentication in the
//       browser is insecure. Consider using OAuth, instead.");
//
// So the key lives in the Apps Script that already backs the Sheet, and this
// page asks it for a one-hour access token. Same deployment, same shared
// token, no second piece of infrastructure -- and the browser never sees a
// credential that outlives the session.
//
// THREE THINGS READ OFF THE SDK, LIKE THE THREE ABOVE
// 1. `setAuthToken`'s SEVENTH argument is `updateAuthLibrary`, and passing
//    `false` is what makes this path work without Google Identity Services at
//    all: the build reads `f===!1?g&&g():Aj(function(){g&&g()})`, and `Aj` is
//    the GIS loader. A token we already hold needs no sign-in library.
// 2. REFRESH IS THE SDK'S JOB IF YOU GIVE IT ONE. Applying a token sets
//    `setTimeout(Cj, expires_in*1000*.81)`, and `Cj` calls whatever
//    `setAuthTokenRefresher` was handed. Point that at the broker and the hour
//    boundary stops being this page's problem -- no second timer, and a token
//    that is renewed on the SDK's schedule rather than ours.
// 3. `Cj` REFUSES TO REFRESH WHILE THE CLIENT ID IS NULL (`wj&&xj`). `xj` is
//    `setAuthToken`'s first argument, so it gets a non-empty placeholder. Our
//    refresher ignores what it is handed; it exists to keep that guard true.
//
// The panel stays exactly as usable without any of this: 'auto' means try, and
// a deployment with no service account shows the sign-in button it always did.
// ════════════════════════════════════════════════════════════════════════════

//: Not an OAuth client id and never sent anywhere -- see note 3 above.
const EE_BROKER_CLIENT = 'recover-labelling-service-account';

//: Apps Script's /exec answers an HTML 404 every so often on an endpoint that
//: is otherwise healthy -- measured at 1 request in 4 against this deployment,
//: with the three either side of it fine. Single-shot, that is a whole
//: labelling session with no overlays: 'auto' falls back to the sign-in button
//: nobody can complete and 'service' shows a deployment fault, both for a fault
//: that has already gone away. The hourly refresh runs through here too, so a
//: retry also keeps a session from losing Earth Engine mid-way.
const EE_TOKEN_TRIES = 3;

function eeMode() { return CFG.eeAuthMode || 'auto'; }

/** The Apps Script that backs the Sheet, unless a deployment split them. */
function eeBrokerUrl() { return CFG.eeTokenUrl || CFG.sheetUrl || ''; }

function eeServiceWanted() {
  const m = eeMode();
  return (m === 'auto' || m === 'service') && !!eeBrokerUrl();
}

/**
 * A token from the deployment's service account.
 *
 * @return {?Object} `null` means THIS DEPLOYMENT HAS NOT SET ONE UP, which is
 *   not a failure and must not be shown as one: in 'auto' the button takes
 *   over and the labeller sees the app they saw yesterday. An older Code.gs
 *   that has never heard of `ee_token` answers with its ping, so a 200 with no
 *   `access_token` reads as "not configured" too rather than as an error.
 */
async function eeServiceToken() {
  let last = null;
  for (let i = 0; i < EE_TOKEN_TRIES; i++) {
    if (i) await new Promise(ok => setTimeout(ok, 400 * i));
    try { return await eeServiceTokenOnce(); }
    catch (err) { last = err; }        // a THROW is a transport fault ...
  }                                    // ... `null` is an answer and returns
  throw last;                          //     from the first attempt
}

async function eeServiceTokenOnce() {
  const url = new URL(eeBrokerUrl(), location.href);
  url.searchParams.set('action', 'ee_token');
  if (CFG.submitToken) url.searchParams.set('token', CFG.submitToken);
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const body = await res.json().catch(() => null);
  if (!body || !body.access_token) {
    // The local server says what to run; a published site without a service account
    // is simply not set up for it, which is no error.
    if (CFG.localServer && body && body.error) throw new Error(body.error);
    if (!body || body.configured === false || body.ok === true) return null;
    throw new Error(String(body.error || 'the deployment returned no token'));
  }
  return body;
}

/**
 * Connect on the campaign's account. No gesture, no popup, no client id.
 * @param {{manual?: boolean}} opts `manual` is a button press and may report;
 *   the boot path is silent, because a labeller cannot act on any of it.
 */
async function eeConnectService(opts) {
  const manual = !!(opts && opts.manual);
  if (EE.ready || EE.loading) return false;
  EE.loading = true;
  if (manual) { EE_STEPS.length = 0; $('ee-signin').disabled = true; }
  try {
    if (manual) eeStep('asking the deployment for access', 'busy');
    const tok = await eeServiceToken();
    if (!tok) {                       // no service account here; not an error
      if (manual)
        eeStep('asking the deployment for access', 'bad',
               'this deployment has no service account');
      return false;
    }
    if (manual) eeStep('asking the deployment for access', 'ok');
    const project = tok.project || CFG.eeProject;
    if (!project) throw new Error('the deployment did not name a project');

    if (manual) eeStep('loading the Earth Engine client', 'busy');
    // Set before the SDK loads: it is what stops `Aj` reaching for Google
    // Identity Services, which this path has no use for.
    window.default_gsi = true;
    await loadScript(EE_SDK);
    if (manual) eeStep('loading the Earth Engine client', 'ok');

    ee.data.setAuthTokenRefresher((authArgs, callback) => {
      eeServiceToken().then(t => {
        if (!t) return callback({ error: 'the service account went away' });
        callback({ token_type: 'Bearer', access_token: t.access_token,
                   expires_in: t.expires_in, state: EE_SCOPES.join(' ') });
      }).catch(err => callback({ error: String(err && err.message || err) }));
    });
    ee.data.setAuthToken(
      EE_BROKER_CLIENT, 'Bearer', tok.access_token, tok.expires_in, EE_SCOPES,
      undefined,   // callback -- with updateAuthLibrary false it is synchronous
      false,       // updateAuthLibrary: no GIS on this path, see note 1
      true);       // suppressDefaultScopes: earthengine alone, as everywhere

    if (manual) eeStep('starting Earth Engine', 'busy');
    await eeInitialise(project);
    if (manual) eeStep('starting Earth Engine', 'ok');

    CFG.eeProject = project;
    if ($('ee-project') && !$('ee-project').value) $('ee-project').value = project;
    eeOnConnected('service');
    return true;
  } catch (err) {
    // Quiet in the UI is not the same as quiet everywhere. The panel says
    // nothing in 'auto' -- a red step about a token broker is noise to the
    // labeller reading it -- but the person who DEPLOYED this needs the reason,
    // and a silently-swallowed 403 is a browser reproduction to diagnose
    // instead of one line in the console.
    console.warn('[label-app] the campaign Earth Engine account did not '
      + 'connect; falling back to sign-in. Reason:',
      String(err && err.message || err));
    // 'service' and a deliberate press are the two cases that asked to be told
    // on screen as well.
    if (CFG.localServer) {
      EE_STEPS.length = 0;
      eeNote('Earth Engine is not connected: ' + esc(String(err && err.message || err)));
    } else if (manual || eeMode() === 'service') {
      const label = EE_STEPS.length ? EE_STEPS[EE_STEPS.length - 1].label
                                    : 'campaign account';
      eeStep(label, 'bad', String(err && err.message || err));
      eeNote($('ee-note').innerHTML
        + '<div style="margin-top:7px;line-height:1.45">This is a deployment '
        + 'problem, not an interpretation problem. Reference layers are optional '
        + 'and your labels are safe. Ask the project administrator to run '
        + '<code>eeTokenSelfTest()</code> in the Sheet\u2019s Apps Script '
        + 'editor.</div>');
    }
    if (manual) $('ee-signin').disabled = false;
    return false;
  } finally {
    EE.loading = false;
  }
}

/** `ee.initialize`, promised and bounded. The project is its SIXTH argument
 *  and there is no setter; see the note at the top of this section. */
function eeInitialise(project) {
  return new Promise((ok, bad) => {
    let settled = false;
    const guard = setTimeout(() => { if (!settled) { settled = true;
      bad(new Error('Earth Engine did not answer')); } }, 60000);
    ee.initialize(
      null, null,
      () => { if (!settled) { settled = true; clearTimeout(guard); ok(); } },
      err => { if (!settled) { settled = true; clearTimeout(guard);
               bad(new Error(String(err && err.message || err))); } },
      null,
      project || undefined);
  });
}

/** Everything that becomes true once a token is in, whichever path brought it.
 *  @param {string} mode 'service' or 'oauth' -- the button says which, because
 *  "connected" answers a different question from "connected as whom". */
function eeOnConnected(mode) {
  EE.ready = true;
  EE.mode = mode;
  eeShowSetup(false);
  $('ee-layers').style.display = '';
  const btn = $('ee-signin');
  if (mode === 'service') {
    btn.textContent = CFG.localServer ? 'connected \u2713'
      : 'connected \u2713 — campaign account';
    btn.title = 'Connected on the deployment\u2019s own Earth Engine account, '
      + 'so you did not have to sign in. Press to use your own Google account '
      + 'instead.';
    btn.disabled = false;      // the press is now "use my account", not "connect"
  } else {
    btn.textContent = 'connected \u2713';
    btn.disabled = true;
    // Only ever set after a real round trip: an optimistic flag would make
    // every failed sign-in retry itself silently on every reload.
    eeSave('connected', '1');
  }
  if (mode === 'service')
    eeNote((CFG.localServer ? 'Connected with this computer’s Earth Engine login. '
      : 'Connected to the campaign’s Earth Engine account. ') + 'Interpret the '
      + 'imagery first, then use the reference layers below as supporting '
      + 'evidence; each product has its own dates, resolution and errors.');
  renderEELegend();
  eeShowLayer();
  // A batch with nothing baked has had no evidence to show until now.
  if (S.points[S.i] && !evSchema()) renderEvidence(S.points[S.i]);
  prefetchChips();
  // The strip's note was written before the account came up and says the
  // photographs are still loading. Nothing else redraws it until the next
  // point, so it sat there contradicting a connected app.
  const p = S.points[S.i];
  if (p && EVIDENCE.chips) renderChips(p);
}


// ── what the person signing in has to supply ────────────────────────────────
// Only the Cloud project, which is the thing they actually know. The OAuth
// client id is a per-deployment constant: one is made once, in the Cloud
// project registered for Earth Engine, and then shared by everyone who opens
// the page. GeoLibre gets away with shipping theirs as a default
// (`DEFAULT_GEE_OAUTH_CLIENT_ID` in packages/plugins/src/plugins/
// earth-engine-auth.ts) because it is registered for GeoLibre's own origins;
// a Web-application client validates `origin` exactly, so that id — or any
// other borrowed one — fails with "Error 400: origin_mismatch" the moment it
// is served from somewhere else. Hence: the id has a home in config.js AND a
// box in the panel, and the panel walks you through making one.
//
// Both are kept in localStorage as well, because config.js is the file that
// survives a redeploy of this one and a labeller cannot edit either.
const EE_STORE = 'recover-labels:ee';

function eeSaved() {
  try { return JSON.parse(localStorage.getItem(EE_STORE) || '{}') || {}; }
  catch (e) { return {}; }          // private mode, or someone else's key
}

function eeSave(key, value) {
  const s = eeSaved();
  if (value) s[key] = value; else delete s[key];
  try { localStorage.setItem(EE_STORE, JSON.stringify(s)); } catch (e) {}
}

/** URL parameter wins, then what this browser was told, then config.js. */
function eeLoadSaved() {
  const q = new URLSearchParams(location.search);
  const s = eeSaved();
  if (s.project && !q.get('eeProject') && !q.get('ee_project_id'))
    CFG.eeProject = s.project;
  if (s.clientId && !q.get('eeClientId') && !q.get('ee_client_id'))
    CFG.eeClientId = s.clientId;
}

/** The two boxes are the setting: read them before acting, and remember them.
 *  `change` fires on blur, so clicking the button already flushes them — this
 *  is the belt to that braces, and the single place that writes CFG. */
function eeReadFields() {
  const p = $('ee-project').value.trim(), c = $('ee-client').value.trim();
  $('ee-project').value = p;
  $('ee-client').value = c;
  if (p !== (CFG.eeProject || '')) { CFG.eeProject = p; eeSave('project', p); }
  if (c !== (CFG.eeClientId || '')) { CFG.eeClientId = c; eeSave('clientId', c); }
}

/** Put the deployment boxes back on screen. They live behind a closed
 *  disclosure now -- showing a client id field first thing reads as "this needs
 *  setting up", which is exactly what a labeller must not conclude -- so this
 *  has to open the disclosure as well as the block inside it. */
function eeShowSetup(on) {
  $('ee-setup').style.display = on ? '' : 'none';
  const wrap = $('ee-setup-wrap');
  if (wrap && on) wrap.open = true;
}
