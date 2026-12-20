(() => {
    'use strict';

    const config = window.COLIPETS_SUPABASE_CONFIG || {};
    const appShell = document.getElementById('appShell');
    const authPanel = document.getElementById('colipetsAuthPanel');
    const authForm = document.getElementById('colipetsAuthForm');
    const authMessage = document.getElementById('colipetsAuthMessage');
    const syncStatus = document.getElementById('colipetsSyncStatus');
    const openAuthButton = document.getElementById('colipetsOpenAuth');
    const signOutButton = document.getElementById('colipetsSignOut');
    const ownerKey = '__colipets_cloud_owner';
    const backupPrefix = '__colipets_local_backup:';
    const tombstonesKey = 'colipets_sync_tombstones_v1';
    // This idempotency marker is intentionally stored as a raw string by the
    // Excel importer, so it must never be parsed or uploaded as app JSON.
    const reservedStateKeys = new Set([ownerKey, 'colipets_xlsm_migrated_sha256_v1', 'colipets_migration_issues_v1']);
    const appStateKey = key => !reservedStateKeys.has(key) && (key.startsWith('taller_') || key.startsWith('colipets_'));
    let client;
    let currentUserId;
    let syncTimer;
    let syncQueue = Promise.resolve();
    let appLoaded = false;
    let hooksInstalled = false;
    let activatingUserId;
    let activatingSession;

    function setAuthMessage(message, isError = false) {
        authMessage.textContent = message;
        authMessage.classList.toggle('text-rose-700', isError);
        authMessage.classList.toggle('text-slate-600', !isError);
    }

    function setSyncStatus(message, isError = false) {
        syncStatus.textContent = message;
        syncStatus.classList.toggle('text-rose-700', isError);
        syncStatus.classList.toggle('text-emerald-800', !isError);
    }

    function showLocalMode(message = 'Solo en este dispositivo') {
        currentUserId = undefined;
        authPanel.hidden = true;
        document.getElementById('colipetsCloudControls').hidden = false;
        openAuthButton.hidden = !client;
        signOutButton.hidden = true;
        document.body.classList.remove('cloud-locked');
        setSyncStatus(message);
    }

    function collectLocalState() {
        const state = {};
        for (let index = 0; index < localStorage.length; index += 1) {
            const key = localStorage.key(index);
            if (key && appStateKey(key)) {
                try {
                    state[key] = JSON.parse(localStorage.getItem(key));
                } catch (error) {
                    console.warn('Se omitió un dato local que no está guardado como JSON:', key);
                }
            }
        }
        return state;
    }

    function stableValue(value) {
        if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
        if (value && typeof value === 'object') {
            return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableValue(value[key])}`).join(',')}}`;
        }
        return JSON.stringify(value);
    }

    function itemIdentity(value, key) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            const catalogKeys = ['taller_pt_vla', 'taller_mp_vla', 'taller_nofab_v1', 'taller_clientes_v1'];
            const identity = value.id || value.operationId || value.numero ||
                (key === 'colipets_balance_monthly_v1' ? value.period : '') ||
                (catalogKeys.includes(key) ? value.codigo || value.nombre : '');
            if (identity) return String(identity);
        }
        return stableValue(value);
    }

    function mergeValue(localValue, cloudValue, key) {
        if (Array.isArray(localValue) && Array.isArray(cloudValue)) {
            const merged = localValue.map(value => value);
            const indexByIdentity = new Map(merged.map((value, index) => [itemIdentity(value, key), index]));
            for (const cloudValueItem of cloudValue) {
                const identity = itemIdentity(cloudValueItem, key);
                const existingIndex = indexByIdentity.get(identity);
                if (existingIndex === undefined) {
                    indexByIdentity.set(identity, merged.length);
                    merged.push(cloudValueItem);
                } else {
                    merged[existingIndex] = mergeValue(merged[existingIndex], cloudValueItem, key);
                }
            }
            return merged;
        }

        if (localValue && cloudValue &&
            typeof localValue === 'object' && typeof cloudValue === 'object' &&
            !Array.isArray(localValue) && !Array.isArray(cloudValue)) {
            const merged = { ...localValue };
            for (const [property, value] of Object.entries(cloudValue)) {
                if (property === 'void') {
                    merged.void = Boolean(merged.void || value);
                    continue;
                }
                merged[property] = Object.hasOwn(merged, property)
                    ? mergeValue(merged[property], value, property)
                    : value;
            }
            return merged;
        }

        return cloudValue === undefined ? localValue : cloudValue;
    }

    function applyTombstones(state) {
        const tombstones = Array.isArray(state[tombstonesKey]) ? state[tombstonesKey] : [];
        const deletedByKey = new Map();
        for (const tombstone of tombstones) {
            if (!tombstone || typeof tombstone.key !== 'string' || typeof tombstone.identity !== 'string') continue;
            if (!appStateKey(tombstone.key) || tombstone.key === tombstonesKey) continue;
            if (!deletedByKey.has(tombstone.key)) deletedByKey.set(tombstone.key, new Map());
            const deletedAt=Date.parse(tombstone.deletedAt)||0,prior=deletedByKey.get(tombstone.key).get(tombstone.identity)||0;
            deletedByKey.get(tombstone.key).set(tombstone.identity,Math.max(prior,deletedAt));
        }

        if (!deletedByKey.size) return state;
        const filtered = { ...state };
        for (const [key, values] of Object.entries(state)) {
            const deletedIdentities = deletedByKey.get(key);
            if (!deletedIdentities || !Array.isArray(values)) continue;
            filtered[key] = values.filter(value => {
                const deletedAt=deletedIdentities.get(itemIdentity(value,key));
                if(deletedAt===undefined)return true;
                const createdAt=Date.parse(value?.createdAt||value?.created_at)||0;
                return createdAt>deletedAt;
            });
        }
        return filtered;
    }

    function applyReversalState(state) {
        const movements = state['taller_movimientos_v1'];
        if (!Array.isArray(movements)) return state;
        const reversedIds = new Set(movements.filter(item => item && item.type === 'anulacion' && !item.void)
            .flatMap(item => Array.isArray(item.reversedMovementIds) ? item.reversedMovementIds : []));
        if (!reversedIds.size) return state;
        return { ...state, 'taller_movimientos_v1': movements.map(item => reversedIds.has(item.id) ? { ...item, void: true } : item) };
    }

    function mergeState(localState, cloudState, cloudIsAuthoritative = false) {
        const merged = { ...localState };
        for (const [key, cloudValue] of Object.entries(cloudState || {})) {
            if (!appStateKey(key)) continue;
            const catalogKeys = ['taller_pt_vla', 'taller_mp_vla', 'taller_nofab_v1', 'taller_clientes_v1'];
            merged[key] = cloudIsAuthoritative && catalogKeys.includes(key)
                ? cloudValue
                : Object.hasOwn(merged, key)
                ? mergeValue(merged[key], cloudValue, key)
                : cloudValue;
        }
        return applyReversalState(applyTombstones(merged));
    }

    function storeLocalState(state, replace = false) {
        const localBalances = JSON.parse(localStorage.getItem('colipets_balance_monthly_v1') || '[]');
        if (Array.isArray(localBalances) && localBalances.length) {
            const rules = window.COLIPETS_LEDGER_RULES;
            if (!rules) throw new Error('No se cargaron las validaciones para proteger los periodos cerrados.');
            rules.assertClosedPeriodIntegrity(
                JSON.parse(localStorage.getItem('taller_movimientos_v1') || '[]'),
                state.taller_movimientos_v1 || [],
                localBalances,
                state.colipets_balance_monthly_v1 || []
            );
        }
        let changed = false;
        if (replace) {
            for (let index = localStorage.length - 1; index >= 0; index -= 1) {
                const key = localStorage.key(index);
                if (key && appStateKey(key)) {
                    localStorage.removeItem(key);
                    changed = true;
                }
            }
        }
        for (const [key, value] of Object.entries(state)) {
            if (!appStateKey(key)) continue;
            const serialized = JSON.stringify(value);
            if (localStorage.getItem(key) !== serialized) {
                localStorage.setItem(key, serialized);
                changed = true;
            }
        }
        if (changed) window.dispatchEvent(new Event('colipets-state-updated'));
    }

    function showAuthPanel(message = '') {
        document.body.classList.add('cloud-locked');
        authPanel.hidden = false;
        document.getElementById('colipetsCloudControls').hidden = true;
        setAuthMessage(message);
        authForm.elements.email.focus();
    }

    function loadScript(source) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = source;
            script.async = false;
            script.onload = resolve;
            script.onerror = () => reject(new Error(`No se pudo cargar ${source}.`));
            document.body.appendChild(script);
        });
    }

    async function loadApplication() {
        if (appLoaded) return;
        await loadScript('./src/legacy/clean-baseline.js?v=46');
        await loadScript('./src/legacy/original-calculator.js');
        if (document.readyState === 'complete' && typeof window.onload === 'function') window.onload();
        await loadScript('./src/app.js?v=60');
        if (document.readyState === 'complete') window.dispatchEvent(new Event('load'));
        appLoaded = true;
        authPanel.hidden = true;
        document.getElementById('colipetsCloudControls').hidden = false;
        document.body.classList.remove('cloud-locked');
    }

    function scheduleSync() {
        if (!currentUserId) return;
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
            syncQueue = syncQueue
                .then(syncNow)
                .catch(error => {
                    console.error('Error al sincronizar los datos de COLIPETS:', error);
                    setSyncStatus(`Error al sincronizar: ${error.message}`, true);
                });
        }, 700);
    }

    setInterval(scheduleSync, 60_000);

    async function syncNow() {
        if (!currentUserId) return;
        for (let attempt = 0; attempt < 3; attempt += 1) {
            setSyncStatus('Sincronizando…');
            const requestState = collectLocalState();
            const { data, error } = await client.rpc('sync_colipets_app_state', {
                p_data: requestState
            });
            if (error) throw new Error(error.message);
            const savedState = Array.isArray(data) ? data[0] : data;
            if (!savedState || !savedState.data) {
                throw new Error('Supabase no devolvió el estado guardado de COLIPETS.');
            }

            const latestLocalState = collectLocalState();
            if (stableValue(latestLocalState) !== stableValue(requestState)) {
                if (attempt < 2) continue;
                throw new Error('Se siguieron registrando cambios durante la sincronización. No se aplicó una respuesta desactualizada; vuelve a intentar.');
            }

            const merged = mergeState(latestLocalState, savedState.data, true);
            storeLocalState(merged);
            setSyncStatus(`Sincronizado · ${new Date(savedState.updated_at).toLocaleTimeString()}`);
            return;
        }
    }

    function watchForLocalChanges() {
        if (hooksInstalled) return;
        const originalSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            const result = originalSetItem.call(this, key, value);
            if (this === localStorage && appStateKey(String(key))) scheduleSync();
            return result;
        };

        const originalRemoveItem = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function (key) {
            const result = originalRemoveItem.call(this, key);
            if (this === localStorage && appStateKey(String(key))) scheduleSync();
            return result;
        };

        window.addEventListener('storage', event => {
            if (appStateKey(event.key || '') && currentUserId) scheduleSync();
        });
        hooksInstalled = true;
    }

    async function loadUserSnapshot(user) {
        const [ownerResult, stateResult] = await Promise.all([
            client
                .from('colipets_sync_owner')
                .select('user_id')
                .maybeSingle(),
            client
                .from('colipets_app_state')
                .select('data')
                .maybeSingle()
        ]);
        const { data: syncOwner, error: ownerError } = ownerResult;
        if (ownerError) {
            throw new Error(`No se pudo verificar la autorización de sincronización: ${ownerError.message}`);
        }
        if (!syncOwner || syncOwner.user_id !== user.id) {
            throw new Error('La cuenta inició sesión, pero aún no está autorizada para sincronizar. El administrador debe autorizarla en Supabase.');
        }

        const { data: savedState, error } = stateResult;
        if (error) throw new Error(error.message);
        return savedState;
    }

    async function prepareUserState(user) {
        await loadApplication();
        if (!authPanel.hidden) setAuthMessage('Verificando autorización y datos…');
        const savedState = await loadUserSnapshot(user);

        const previousOwner = localStorage.getItem(ownerKey);
        if (previousOwner && previousOwner !== user.id) {
            const previousBackup = backupPrefix + previousOwner;
            localStorage.setItem(previousBackup, JSON.stringify(collectLocalState()));
            for (let index = localStorage.length - 1; index >= 0; index -= 1) {
                const key = localStorage.key(index);
                if (key && appStateKey(key)) localStorage.removeItem(key);
            }
            const userBackup = localStorage.getItem(backupPrefix + user.id);
            if (userBackup) storeLocalState(JSON.parse(userBackup));
        }

        const merged = mergeState(collectLocalState(), savedState?.data || {});
        storeLocalState(merged);
        currentUserId = user.id;
        if (!authPanel.hidden) setAuthMessage('Guardando la sincronización inicial…');
        const { error: syncError } = await client.rpc('sync_colipets_app_state', {
            p_data: merged
        });
        if (syncError) {
            currentUserId = undefined;
            throw new Error(syncError.message);
        }

        localStorage.setItem(ownerKey, user.id);
        watchForLocalChanges();
        setSyncStatus(`Sincronizado · ${user.email || 'cuenta compartida'}`);
        document.getElementById('colipetsCloudControls').hidden = false;
        openAuthButton.hidden = true;
        signOutButton.hidden = false;
        authPanel.hidden = true;
        document.body.classList.remove('cloud-locked');
        subscribeToRemoteChanges(user.id);
    }

    function subscribeToRemoteChanges(userId) {
        client.channel(`colipets-state-${userId}`)
            .on('postgres_changes', {
                event: 'UPDATE',
                schema: 'public',
                table: 'colipets_app_state',
                filter: `user_id=eq.${userId}`
            }, payload => {
                const incoming = payload.new?.data;
                if (!incoming || !currentUserId) return;
                const localState = collectLocalState();
                const mergedState = mergeState(localState, incoming, true);
                if (stableValue(mergedState) === stableValue(localState)) return;
                storeLocalState(mergedState);
                setSyncStatus('Actualizado desde otro dispositivo · guardando cambios…');
                scheduleSync();
            })
            .subscribe((status, error) => {
                if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                    console.error('No se pudo activar la sincronización en tiempo real de COLIPETS:', error);
                    setSyncStatus('Actualización en tiempo real no disponible; se reintentará automáticamente.', true);
                }
            });
    }

    async function activateSession(session) {
        if (!session?.user || currentUserId === session.user.id) return activatingSession;
        if (activatingUserId === session.user.id) return activatingSession;
        activatingUserId = session.user.id;
        activatingSession = (async () => {
            const authPanelWasOpen = !authPanel.hidden;
            setSyncStatus('Conectando y sincronizando…');
            try {
                await prepareUserState(session.user);
            } catch (error) {
                console.error('No se pudo preparar la cuenta de COLIPETS en Supabase:', error);
                if (authPanelWasOpen) {
                    showAuthPanel(`No se pudo preparar la sincronización: ${error.message}`);
                } else {
                    showLocalMode(`No se pudo sincronizar: ${error.message}. Tus datos siguen en este dispositivo.`);
                }
            } finally {
                activatingUserId = undefined;
                activatingSession = undefined;
            }
        })();
        return activatingSession;
    }

    function setupAuthentication() {
        const url = String(config.url || '').trim();
        const anonKey = String(config.anonKey || '').trim();
        if (!url || !anonKey || !window.supabase) {
            showLocalMode();
            return;
        }

        client = window.supabase.createClient(url, anonKey);
        showLocalMode('Solo en este dispositivo · inicia sesión para sincronizar');
        openAuthButton.addEventListener('click', () => {
            showAuthPanel('Inicia sesión o crea una cuenta para sincronizar tus datos entre dispositivos.');
        });
        authForm.addEventListener('submit', async event => {
            event.preventDefault();
            const email = authForm.elements.email.value.trim();
            const password = authForm.elements.password.value;
            setAuthMessage('Validando credenciales…');
            try {
                const { data, error } = await client.auth.signInWithPassword({ email, password });
                if (error) {
                    setAuthMessage(error.message, true);
                    return;
                }
                await activateSession(data.session);
            } catch (error) {
                console.error('Error al iniciar sesión en COLIPETS:', error);
                setAuthMessage(`No se pudo iniciar sesión: ${error.message}`, true);
            }
        });

        document.getElementById('colipetsSignUp').addEventListener('click', async () => {
            const email = authForm.elements.email.value.trim();
            const password = authForm.elements.password.value;
            if (!email || password.length < 8) {
                setAuthMessage('Escribe tu correo y una contraseña de al menos 8 caracteres.', true);
                return;
            }
            setAuthMessage('Creando la cuenta compartida…');
            try {
                const { data, error } = await client.auth.signUp({
                    email,
                    password,
                    options: { emailRedirectTo: window.location.href }
                });
                if (error) {
                    setAuthMessage(error.message, true);
                    return;
                }
                if (data.session) {
                    await activateSession(data.session);
                } else {
                    setAuthMessage('Cuenta creada. Confirma el correo y después inicia sesión en este equipo y en los demás.');
                }
            } catch (error) {
                console.error('Error al crear la cuenta compartida de COLIPETS:', error);
                setAuthMessage(`No se pudo crear la cuenta: ${error.message}`, true);
            }
        });

        document.getElementById('colipetsUseOffline').addEventListener('click', async () => {
            showLocalMode();
        });

        signOutButton.addEventListener('click', async () => {
            clearTimeout(syncTimer);
            try {
                await syncNow();
                const { error } = await client.auth.signOut();
                if (error) throw new Error(error.message);
            } catch (error) {
                console.error('No se pudo guardar o cerrar la sesión de COLIPETS:', error);
                setSyncStatus(`No se pudo cerrar sesión: ${error.message}`, true);
                return;
            }
            showLocalMode('Sesión cerrada · los datos siguen en este dispositivo');
        });

        client.auth.onAuthStateChange((event, session) => {
            if (event === 'SIGNED_IN' && session) {
                queueMicrotask(() => activateSession(session));
            }
            if (event === 'SIGNED_OUT') {
                showLocalMode('Sesión cerrada · los datos siguen en este dispositivo');
            }
        });

        client.auth.getSession()
            .then(({ data, error }) => {
                if (error) {
                    console.error('No se pudo comprobar la sesión de COLIPETS:', error);
                    showLocalMode('Modo local · no se pudo comprobar la sesión');
                    return;
                }
                if (data.session) {
                    return activateSession(data.session);
                }
            })
            .catch(error => {
                console.error('No se pudo comprobar la sesión de COLIPETS:', error);
                showLocalMode('Modo local · no se pudo comprobar la sesión');
            });
    }

    loadApplication()
        .then(() => {
            if (!config.url || !config.anonKey) {
                setupAuthentication();
                return;
            }
            return loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2')
                .then(setupAuthentication)
                .catch(error => {
                    console.error('No se pudo cargar el cliente de Supabase:', error);
                    showLocalMode('Modo local · conexión de sincronización no disponible');
                });
        })
        .catch(error => {
            console.error('No se pudo iniciar COLIPETS:', error);
            showAuthPanel(`No se pudo iniciar COLIPETS: ${error.message}`);
        });
})();
