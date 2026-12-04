/**
 * Authenticated Coach workspace bootstrap (same-origin with portal).
 * Supabase client_dossiers is the SoT for the selected real client.
 * Offline calculator localStorage remains unchanged outside this bootstrap.
 * Publishable Supabase key only — never service_role.
 */
import { getPortalSupabase, recoverSession, redirectClean } from './auth-session.js';
import { brandIdFromOrganizationSlug } from '/src/coach/workspace/org-brand.mjs';
import {
  assertWorkspaceClientAccess,
  NUTRITION_ENTITLEMENT_DENIED_CODE,
  NUTRITION_ENTITLEMENT_DENIED_MESSAGE,
  parseClientIdParam,
  workspaceOpenPath,
} from '/src/coach/workspace/workspace-access.mjs';
import {
  resolveWorkspaceOpenState,
  renderWorkspaceClientMenu,
  shouldProceedWorkspaceClientSwitch,
  waitForWorkspaceCalculatorReady,
  canonicalizePersistedDossierPayload,
  isPersistedDossierDirty,
  lockWorkspaceAccessDenied,
  WORKSPACE_ACCESS_DENIED_MESSAGE,
} from '/src/coach/workspace/workspace-dossier-ui.mjs';
import { nutritionEligibleClients } from '/src/coach/domain/client-service-entitlements.mjs';
import { attachWorkspaceMeta } from '/src/coach/services/storage/dossier-schema.mjs';
import { createSupabaseClientDossierStore } from '/src/coach/services/storage/supabase-client-dossier-store.mjs';
import { KR_PUBLISH_BUTTON_LABEL, krPublicationStatus } from '/src/coach/publication/kr-publication-action.mjs';
import {
  nextPublicationAttempt,
  publicationClickDecision,
} from '/src/coach/publication/publication-attempt.mjs';
import { notifySavedNutritionDossier } from '/src/coach/portal/notify-dossier-mirror.mjs';
import { calcPortionsApi } from '/src/coach/client/server-nutrition-api.mjs';
import {
  editableNutritionSnapshot, isLegacySaveModel, saveLegacyDossierSnapshot, useGuardedNutritionSave,
} from '/src/coach/workspace/nutrition-save-integrity.mjs';
import {
  buildWorkspaceIntakeLandmarksHtml,
  describeWorkspaceIntakeLandmarks,
} from '/src/coach/workspace/workspace-intake-landmarks.mjs';

function clientIdFromLocation() {
  const params = new URLSearchParams(window.location.search);
  return parseClientIdParam(params.get('client_id'));
}

function ensureBanner() {
  let el = document.getElementById('workspace-context-banner');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'workspace-context-banner';
  el.setAttribute('role', 'status');
  el.style.cssText = [
    'position:sticky',
    'top:0',
    'z-index:9999',
    'padding:10px 16px',
    'background:#0f172a',
    'color:#e2e8f0',
    'font:600 14px/1.4 system-ui,sans-serif',
    'border-bottom:3px solid #ED1136',
    'display:flex',
    'gap:16px',
    'flex-wrap:wrap',
    'align-items:center',
    'justify-content:space-between',
  ].join(';');
  document.body.prepend(el);
  return el;
}

function ensureStatusSlot(banner) {
  let status = document.getElementById('workspace-persist-status');
  if (status) return status;
  status = document.createElement('div');
  status.id = 'workspace-persist-status';
  status.style.cssText = 'flex:1 0 100%;font:500 13px/1.35 system-ui,sans-serif;color:#94a3b8;';
  banner.appendChild(status);
  return status;
}

function setPersistStatus(message, kind = 'ok') {
  const banner = ensureBanner();
  const status = ensureStatusSlot(banner);
  status.textContent = message || '';
  status.style.color = kind === 'error' ? '#fecaca' : kind === 'busy' ? '#fde68a' : '#86efac';
}

function renderBanner(ctx, message, kind = 'ok') {
  const el = ensureBanner();
  const color = kind === 'error' ? '#fecaca' : '#e2e8f0';
  const border = kind === 'error' ? '#dc2626' : '#ED1136';
  el.style.borderBottomColor = border;
  el.style.color = color;
  // Portal return control is server-injected HTML; banner innerHTML must not own it.
  if (!ctx) {
    el.innerHTML = `<span>${escapeHtml(message)}</span>`;
    return;
  }
  el.innerHTML = `
    <span>
      Dossier : <strong>${escapeHtml(ctx.fullName)}</strong>
      · Org : <strong>${escapeHtml(ctx.organizationName)}</strong> (${escapeHtml(ctx.organizationSlug)})
      · Marque PDF : <strong>${escapeHtml(ctx.brandId === 'elevate' ? 'Elevate Fitness' : 'KR Kinetics')}</strong>
      · Rôle : ${escapeHtml(ctx.role)}
    </span>
  `;
  ensureStatusSlot(el);
  if (message) setPersistStatus(message, kind === 'error' ? 'error' : kind === 'busy' ? 'busy' : 'ok');
}

function renderIntakeLandmarks(landmarks) {
  document.getElementById('intake-client-landmarks')?.remove();
  const html = buildWorkspaceIntakeLandmarksHtml(landmarks, escapeHtml);
  if (!html) return;
  const host = document.querySelector('.profile-bar') || document.querySelector('main') || document.body;
  const wrap = document.createElement('div');
  wrap.innerHTML = html.trim();
  const card = wrap.firstElementChild;
  if (!card) return;
  card.style.cssText = [
    'margin:12px 16px 0',
    'padding:14px 16px',
    'border:1px solid #d7e0ec',
    'background:#f8fafc',
    'border-radius:10px',
    'font:500 14px/1.45 system-ui,sans-serif',
    'color:#0f172a',
  ].join(';');
  const title = card.querySelector('h2');
  if (title) {
    title.style.cssText = 'margin:0 0 8px;font:800 12px/1.2 system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#071B41';
  }
  const list = card.querySelector('ul');
  if (list) {
    list.style.cssText = 'margin:0;padding:0;list-style:none;display:grid;gap:4px';
  }
  if (host.parentNode) host.parentNode.insertBefore(card, host);
  else document.body.prepend(card);
}

async function loadSubmittedIntakeLandmarks(supabase, clientId) {
  if (!supabase || !clientId) return null;
  try {
    const { data, error } = await supabase
      .from('client_intake_responses')
      .select('answers,submitted_at,status')
      .eq('client_id', clientId)
      .eq('status', 'submitted')
      .order('submitted_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data || data.status !== 'submitted') return null;
    const answers = data.answers && typeof data.answers === 'object' && !Array.isArray(data.answers)
      ? data.answers
      : {};
    return describeWorkspaceIntakeLandmarks(answers, data.submitted_at);
  } catch {
    return null;
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadMembership(supabase, userId) {
  const { data, error } = await supabase
    .from('memberships')
    .select('role, organization_id, organizations(id, slug, name)')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data?.organizations) throw new Error('Aucun membership organisation trouvé.');
  return {
    role: data.role,
    organizationId: data.organization_id,
    organization: data.organizations,
  };
}

async function fetchClient(supabase, clientId) {
  const { data, error } = await supabase
    .from('clients')
    .select('id, full_name, notes, organization_id, is_fictional, service_type')
    .eq('id', clientId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Clients visible to the current session via RLS (same org only). */
async function fetchOrganizationClients(supabase, organizationId) {
  const { data, error } = await supabase
    .from('clients')
    .select('id, full_name, organization_id, is_fictional, service_type')
    .eq('organization_id', organizationId)
    .eq('is_fictional', false)
    .order('full_name', { ascending: true });
  if (error) throw error;
  return nutritionEligibleClients(data || []);
}

function ensureCurrentClientListed(clients, ctx) {
  if (clients.some((row) => row.id === ctx.clientId)) return clients;
  return [
    ...clients,
    { id: ctx.clientId, full_name: ctx.fullName, organization_id: ctx.organizationId, is_fictional: false },
  ];
}

function applyWorkspacePayload(payload, ctx) {
  const prepared = attachWorkspaceMeta(payload, {
    clientId: ctx.clientId,
    organizationSlug: ctx.organizationSlug,
    fullName: ctx.fullName,
  });
  const displayName = String(prepared.nom || ctx.fullName).trim() || ctx.fullName;
  window.appliquerProfilData(prepared, displayName);
  const select = document.getElementById('liste_profils');
  if (select) select.value = ctx.clientId;
  return displayName;
}

/**
 * Workspace persistence + org client selector (replaces offline profile picker).
 */
function installWorkspacePersistence(supabase, ctx, userId, orgClients) {
  const dossierStore = createSupabaseClientDossierStore(supabase);
  const localStore = window.CoachClientProfileStore;
  /** @type {object|null} last successfully loaded/saved canonical dossier payload */
  let cleanPayload = null;
  const guardedSave = useGuardedNutritionSave(ctx, window.COACH_FEATURES);
  let sourceModel = null;
  let sourceLoaded = false;
  let savePending = false;
  function setLoadedSource(model, ready) {
    sourceModel = model ?? null;
    sourceLoaded = ready === true;
  }
  // Read-only provenance; never grants write or publish authority.
  if (guardedSave) window.__coachLegacyPdfSource = () => Object.freeze({
    loaded: sourceLoaded, model: sourceModel,
  });
  const comparable = payload => guardedSave ? editableNutritionSnapshot(payload) : payload;
  const clients = ensureCurrentClientListed(orgClients, ctx);

  /** Same payload shape written to Supabase — excludes client selector / chrome. */
  function getPersistedDossierPayload() {
    const nom = (document.getElementById('nom_athlete')?.value || '').trim() || ctx.fullName;
    const raw = window.getProfilData(nom);
    if (guardedSave) raw.calculationModelVersion = isLegacySaveModel(sourceModel) ? 'legacy-a' : sourceModel;
    return attachWorkspaceMeta(raw, {
      clientId: ctx.clientId,
      organizationSlug: ctx.organizationSlug,
      fullName: ctx.fullName,
    });
  }

  function refreshClientMenu() {
    const select = document.getElementById('liste_profils');
    renderWorkspaceClientMenu(select, {
      clients,
      selectedClientId: ctx.clientId,
    });
    if (select) select.onchange = () => window.chargerProfil();
  }

  function markCleanFromCurrent() {
    cleanPayload = canonicalizePersistedDossierPayload(comparable(getPersistedDossierPayload()));
  }

  function isDirty() {
    return isPersistedDossierDirty(cleanPayload, comparable(getPersistedDossierPayload()));
  }

  // Test/diagnostics only — never logged to network.
  window.__coachWorkspaceDirtyProbe = function workspaceDirtyProbe() {
    const current = getPersistedDossierPayload();
    const dirty = isPersistedDossierDirty(cleanPayload, comparable(current));
    return {
      dirty,
      hasClean: cleanPayload != null,
      cleanAge: cleanPayload?.age ?? null,
      currentAge: current?.age ?? null,
      cleanNotes: cleanPayload?.coachNotes ?? null,
      currentNotes: current?.coachNotes ?? null,
    };
  };

  // Block ambiguous localStorage writes while workspace SoT is active.
  if (localStore && typeof localStore.saveProfile === 'function') {
    localStore.saveProfile = function workspaceBlockLocalSave() {
      throw new Error(
        'En mode workspace, utilisez « Sauvegarder » pour persister dans Supabase. La sauvegarde localStorage est désactivée.',
      );
    };
  }

  // Never re-list offline calculator profiles into the workspace menu.
  window.initProfils = function workspaceInitProfils() {
    refreshClientMenu();
  };
  refreshClientMenu();

  window.sauvegarderProfil = async function workspaceSauvegarderProfil() {
    if (guardedSave) {
      if (savePending || publicationPending) return;
      if (!sourceLoaded || !isLegacySaveModel(sourceModel)) {
        setPersistStatus('Dossier source non confirmé ou modèle non pris en charge. Sauvegarde refusée.', 'error');
        return;
      }
      savePending = true;
      if (saveBtn) saveBtn.disabled = true;
    }
    try {
      setPersistStatus('Sauvegarde en cours…', 'busy');
      const nom = (document.getElementById('nom_athlete')?.value || '').trim() || ctx.fullName;
      if (document.getElementById('nom_athlete')) {
        document.getElementById('nom_athlete').value = nom;
      }
      if (guardedSave) {
        const result = await saveLegacyDossierSnapshot({
          capture: getPersistedDossierPayload,
          calculate: calcPortionsApi,
          persist: payload => dossierStore.saveClientDossier(ctx.clientId, payload, {
            organizationId: ctx.organizationId, userId,
          }),
        });
        // A later edit must not be mistaken for the successfully persisted snapshot.
        cleanPayload = canonicalizePersistedDossierPayload(result.cleanSnapshot);
        sourceModel = 'legacy-a';
        refreshClientMenu();
      } else {
        const payload = getPersistedDossierPayload();
        await dossierStore.saveClientDossier(ctx.clientId, payload, {
          organizationId: ctx.organizationId, userId,
        });
        refreshClientMenu();
        markCleanFromCurrent();
      }
      if (ctx.brandId === 'kr') {
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          await notifySavedNutritionDossier({
            accessToken: sessionData?.session?.access_token,
            clientId: ctx.clientId,
            updatedAt: new Date().toISOString(),
          });
        } catch {
          setPersistStatus('Dossier sauvegardé. L’indicateur Master Coach n’a pas été mis à jour.'
            + (guardedSave && isDirty() ? ' Des modifications plus récentes restent à sauvegarder.' : ''), 'ok');
          return;
        }
      }
      setPersistStatus(guardedSave && isDirty()
        ? 'Dossier sauvegardé. Des modifications plus récentes restent à sauvegarder.'
        : 'Dossier sauvegardé', 'ok');
    } catch (err) {
      // Keep previous cleanPayload — failed save must remain dirty if form differs.
      const msg = err?.message || String(err);
      setPersistStatus(`Erreur de sauvegarde : ${msg}`, 'error');
      window.alert(`Impossible de sauvegarder le dossier : ${msg}`);
    } finally {
      if (guardedSave) {
        savePending = false;
        if (saveBtn) saveBtn.disabled = false;
      }
    }
  };

  const saveBtn = document.querySelector('button[onclick*="sauvegarderProfil"]');
  if (saveBtn) {
    saveBtn.setAttribute('onclick', 'sauvegarderProfil()');
  }

  let publishBtn = null;
  let publicationAttemptId = null;
  let publicationPending = false;
  let publicationSucceeded = false;

  async function onPublishKrKinetics() {
    if (guardedSave && (savePending || !sourceLoaded || !isLegacySaveModel(sourceModel))) {
      setPersistStatus('Attendez la sauvegarde ou vérifiez le dossier source avant de publier.', 'error');
      return;
    }
    const decision = publicationClickDecision({ isDirty: isDirty(), pending: publicationPending });
    if (!decision.ok) {
      if (decision.message) setPersistStatus(decision.message, 'error');
      return;
    }
    const attempt = nextPublicationAttempt({
      currentAttemptId: publicationAttemptId,
      pending: false,
      lastSucceeded: publicationSucceeded,
    });
    if (attempt.generate) publicationAttemptId = crypto.randomUUID();
    publicationPending = true;
    if (publishBtn) publishBtn.disabled = true;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const response = await fetch('/api/coach-publish-nutrition', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionData?.session?.access_token || ''}`,
        },
        body: JSON.stringify({
          client_id: ctx.clientId,
          organization_id: ctx.organizationId,
          publication_attempt_id: publicationAttemptId,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.ok !== true || typeof payload.revisionNumber !== 'number') {
        publicationSucceeded = false;
        setPersistStatus(payload?.message || krPublicationStatus(payload?.error), 'error');
        return;
      }
      publicationSucceeded = true;
      publicationAttemptId = null;
      setPersistStatus(`Publié dans KR KINETICS · révision ${payload.revisionNumber}`, 'ok');
    } catch {
      publicationSucceeded = false;
      setPersistStatus('Publication refusée. Le dossier n’a pas été modifié.', 'error');
    } finally {
      publicationPending = false;
      if (publishBtn) publishBtn.disabled = false;
    }
  }

  if (ctx.brandId === 'kr' && saveBtn && !document.getElementById('kr-publish-nutrition')) {
    publishBtn = document.createElement('button');
    publishBtn.type = 'button';
    publishBtn.id = 'kr-publish-nutrition';
    publishBtn.textContent = KR_PUBLISH_BUTTON_LABEL;
    publishBtn.className = saveBtn.className;
    publishBtn.addEventListener('click', () => { void onPublishKrKinetics(); });
    saveBtn.insertAdjacentElement('afterend', publishBtn);
  }

  // Select change = switch active client (full navigation loads the other dossier).
  window.chargerProfil = function workspaceChargerProfil() {
    const select = document.getElementById('liste_profils');
    const nextId = parseClientIdParam(select?.value || '');
    const decision = shouldProceedWorkspaceClientSwitch({
      currentClientId: ctx.clientId,
      nextClientId: nextId || '',
      isDirty: isDirty(),
      confirm: (msg) => window.confirm(msg),
    });
    if (!decision.proceed) {
      if (select) select.value = ctx.clientId;
      return;
    }
    // Full navigation clears previous client UI and reloads the target dossier.
    window.location.assign(workspaceOpenPath(nextId));
  };

  const fileInput = document.getElementById('import-profil');
  if (fileInput) {
    fileInput.onchange = async (event) => {
      try {
        const file = event.target.files?.[0];
        if (!file) return;
        setPersistStatus('Import JSON…', 'busy');
        const text = await file.text();
        const data = JSON.parse(text);
        if (guardedSave && (savePending || !sourceLoaded || !isLegacySaveModel(data?.calculationModelVersion))) {
          throw new Error('Import indisponible pendant la sauvegarde ou pour un modèle non pris en charge.');
        }
        if (!data.sexe || (!data.banque && !data.jours)) {
          throw new Error('JSON invalide (sexe + jours/banque requis).');
        }
        const nom = (document.getElementById('nom_athlete')?.value || '').trim()
          || data.nom
          || ctx.fullName;
        applyWorkspacePayload(
          attachWorkspaceMeta(data, {
            clientId: ctx.clientId,
            organizationSlug: ctx.organizationSlug,
            fullName: nom,
          }),
          { ...ctx, fullName: nom },
        );
        if (guardedSave) sourceModel = data.calculationModelVersion ?? null;
        // Import is UI-only until Save — leave dirty.
        setPersistStatus('JSON importé dans l’UI — cliquez Sauvegarder pour persister dans Supabase.', 'ok');
      } catch (err) {
        const msg = err?.message || String(err);
        setPersistStatus(`Import refusé : ${msg}`, 'error');
        window.alert(msg);
      } finally {
        event.target.value = '';
      }
    };
  }

  return { dossierStore, markCleanFromCurrent, refreshClientMenu, getPersistedDossierPayload, isDirty, setLoadedSource };
}

/**
 * Full lock after denied/missing access — generic copy only, no client/org disclosure.
 */
async function enterAccessDeniedState(message = WORKSPACE_ACCESS_DENIED_MESSAGE) {
  renderBanner(null, message, 'error');
  setPersistStatus(message, 'error');
  // Lock immediately so automation waiting on the banner cannot race past an unlocked UI.
  lockWorkspaceAccessDenied(document, message);
  // Neutralize historical calculator entry points that might rehydrate local profiles.
  window.initProfils = function workspaceDeniedInitProfils() {};
  window.sauvegarderProfil = function workspaceDeniedSave() {};
  window.chargerProfil = function workspaceDeniedLoad() {};
  window.supprimerProfil = function workspaceDeniedDelete() {};
  window.appliquerProfilData = function workspaceDeniedApply() {};
  window.importerProfilJSON = function workspaceDeniedImport() {};
  try {
    await waitForWorkspaceCalculatorReady(() => window, 8000);
  } catch {
    // Calculator may be incomplete; re-apply lock after late DOMContentLoaded handlers.
  }
  lockWorkspaceAccessDenied(document, message);
}

async function bootWorkspace() {
  const clientId = clientIdFromLocation();
  if (!clientId) {
    renderBanner(null, 'Ouvrez un client depuis le portail (bouton « Ouvrir la structure alimentaire »).', 'error');
    return;
  }

  renderBanner(null, 'Chargement du dossier…', 'ok');
  setPersistStatus('Chargement du dossier…', 'busy');

  const supabase = getPortalSupabase();
  const session = await recoverSession(supabase);
  if (!session) {
    // No dossier apply before redirect — session recovery path unchanged.
    redirectClean(`/login.html?next=${encodeURIComponent(`/workspace/?client_id=${clientId}`)}`);
    return;
  }

  const membership = await loadMembership(supabase, session.user.id);
  const brandProbe = brandIdFromOrganizationSlug(membership.organization.slug);
  if (!brandProbe) {
    await enterAccessDeniedState();
    return;
  }

  const client = await fetchClient(supabase, clientId);
  let ctx;
  try {
    ctx = assertWorkspaceClientAccess({ client, membership });
  } catch (err) {
    const entitlementDenied = err?.code === NUTRITION_ENTITLEMENT_DENIED_CODE
      || err?.message === NUTRITION_ENTITLEMENT_DENIED_MESSAGE;
    await enterAccessDeniedState(
      entitlementDenied ? NUTRITION_ENTITLEMENT_DENIED_MESSAGE : WORKSPACE_ACCESS_DENIED_MESSAGE,
    );
    return;
  }

  await waitForWorkspaceCalculatorReady(() => window);
  window.choisirPdfCreator(ctx.brandId);

  const orgClients = await fetchOrganizationClients(supabase, ctx.organizationId);
  const workspace = installWorkspacePersistence(supabase, ctx, session.user.id, orgClients);
  window.__COACH_WORKSPACE_CONTEXT__ = Object.freeze({
    userId: session.user.id,
    organizationId: ctx.organizationId,
    organizationSlug: ctx.organizationSlug,
    organizationName: ctx.organizationName,
    role: ctx.role,
    clientId: ctx.clientId,
    brandId: ctx.brandId,
    fullName: ctx.fullName,
    persistence: 'supabase',
  });
  window.COACH_WORKSPACE_CONTEXT = window.__COACH_WORKSPACE_CONTEXT__;

  // Server nutrition path: refresh guide after org context is known (no full-bank fallback).
  if (window.COACH_FEATURES?.serverNutritionEngine && typeof window.chargerCoachData === 'function') {
    try {
      const maybePromise = window.chargerCoachData();
      if (maybePromise && typeof maybePromise.then === 'function') {
        await Promise.race([
          maybePromise.catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 8000)),
        ]);
      }
    } catch {
      // Bridge surfaces a generic retry UI; do not fall back to full-bank routes.
    }
  }

  renderBanner(ctx, 'Chargement du dossier…', 'busy');
  setPersistStatus('Chargement du dossier…', 'busy');

  try {
    const existing = await workspace.dossierStore.loadClientDossier(ctx.clientId);
    const resolved = resolveWorkspaceOpenState(existing, ctx.stub);
    // RC2 is restricted to the authorized KR workspace and the preview environment.
    const nutritionV27Preview = ctx.brandId === 'kr' && ctx.organizationSlug === 'kr-kinetics'
      && window.COACH_FEATURES?.previewTools === true;
    // Capture the saved cells and their cache before applying/recomputing the UI.
    // Never pass client identity, profile or notes to the preview module.
    const previewSnapshot = nutritionV27Preview && resolved.mode === 'existing'
      ? JSON.parse(JSON.stringify({
          calculationModelVersion: resolved.payload.calculationModelVersion,
          jourReposActif: resolved.payload.jourReposActif,
          jours: resolved.payload.jours,
        }))
      : null;
    workspace.setLoadedSource(resolved.payload.calculationModelVersion, false);
    applyWorkspacePayload(resolved.payload, ctx);
    await settleServerNutritionAfterApply();
    workspace.refreshClientMenu();
    workspace.markCleanFromCurrent();
    workspace.setLoadedSource(resolved.payload.calculationModelVersion, true);
    setPersistStatus(resolved.status, resolved.statusKind);
    renderIntakeLandmarks(await loadSubmittedIntakeLandmarks(supabase, ctx.clientId));
    if (nutritionV27Preview) {
      // Failure of a comparison tool must never interfere with the historical workspace.
      void import('/src/coach/workspace/nutrition-v27-panel.mjs')
        .then(({ installNutritionV27Panel }) => installNutritionV27Panel({
          doc: document, ctx, features: window.COACH_FEATURES, savedPayload: previewSnapshot,
        }))
        .catch(() => console.warn('Comparateur V2.7 indisponible.'));
    }
  } catch (err) {
    workspace.setLoadedSource(null, false);
    applyWorkspacePayload(ctx.stub, ctx);
    await settleServerNutritionAfterApply();
    workspace.refreshClientMenu();
    workspace.markCleanFromCurrent();
    setPersistStatus(`Erreur de chargement : ${err.message || err}`, 'error');
    renderIntakeLandmarks(await loadSubmittedIntakeLandmarks(supabase, ctx.clientId));
  }
}

/** Wait for async server nutrition side-effects before freezing the clean dossier snapshot. */
async function settleServerNutritionAfterApply() {
  if (!window.COACH_FEATURES?.serverNutritionEngine) return;
  const withTimeout = (promise, ms) => Promise.race([
    Promise.resolve(promise).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
  try {
    const maybe = typeof window.calculerBesoins === 'function' ? window.calculerBesoins() : null;
    if (maybe && typeof maybe.then === 'function') await withTimeout(maybe, 8000);
  } catch {
    // Generic UI errors are handled by the bridge; dirty baseline still needs a settle point.
  }
  // Allow any queued DOM writes (repartition / eau) then re-capture once stable.
  await new Promise((resolve) => {
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    } else {
      setTimeout(resolve, 0);
    }
  });
  try {
    const again = typeof window.updateCibles === 'function' ? window.updateCibles() : null;
    if (again && typeof again.then === 'function') await withTimeout(again, 5000);
  } catch { /* ignore */ }
}

bootWorkspace().catch(async (err) => {
  console.error(err);
  await enterAccessDeniedState();
});