const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ledgerRules = require('../src/ledger-rules.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'cloud-sync.js'), 'utf8');
const tombstoneMigration = fs.readFileSync(path.join(
    __dirname,
    '..',
    'supabase',
    'migrations',
    '20261211161000_prevent_colipets_sync_resurrection.sql'
), 'utf8');
const start = source.indexOf('    async function syncNow() {');
const end = source.indexOf('\n    function watchForLocalChanges()', start);
const mergeStart = source.indexOf('    function itemIdentity(value, key) {');
const mergeEnd = source.indexOf('\n    function storeLocalState(', mergeStart);

if (start < 0 || end < 0 || mergeStart < 0 || mergeEnd < 0) {
    throw new Error('Could not locate syncNow or merge helpers in src/cloud-sync.js.');
}

const syncNowDeclaration = source.slice(start, end);
const snapshotStart = source.indexOf('    async function loadUserSnapshot(user) {');
const snapshotEnd = source.indexOf('\n    async function prepareUserState', snapshotStart);
if (snapshotStart < 0 || snapshotEnd < 0) {
    throw new Error('Could not locate loadUserSnapshot in src/cloud-sync.js.');
}
const snapshotDeclaration = source.slice(snapshotStart, snapshotEnd);
const mergeHelpers = new Function(
    'stableValue',
    'appStateKey',
    'tombstonesKey',
    `${source.slice(mergeStart, mergeEnd)}\nreturn { itemIdentity, mergeValue, applyTombstones, mergeState };`
)(value => JSON.stringify(value), key => key.startsWith('taller_') || key.startsWith('colipets_'), 'colipets_sync_tombstones_v1');

test('login checks account ownership and saved state concurrently', async () => {
    const calls = [];
    const resolveRequest = {};
    const client = {
        from(table) {
            return {
                select(column) {
                    calls.push({ table, column });
                    return {
                        maybeSingle() {
                            return new Promise(resolve => { resolveRequest[table] = resolve; });
                        }
                    };
                }
            };
        }
    };
    const loadUserSnapshot = new Function(
        'client',
        `${snapshotDeclaration}\nreturn loadUserSnapshot;`
    )(client);
    const pending = loadUserSnapshot({ id: 'authorized-user' });

    assert.deepEqual(calls, [
        { table: 'colipets_sync_owner', column: 'user_id' },
        { table: 'colipets_app_state', column: 'data' }
    ]);

    resolveRequest.colipets_sync_owner({
        data: { user_id: 'authorized-user' },
        error: null
    });
    resolveRequest.colipets_app_state({
        data: { data: { taller_pt_vla: [] } },
        error: null
    });

    assert.deepEqual(await pending, { data: { taller_pt_vla: [] } });
});

test('login rejects a user who is not the authorized sync owner', async () => {
    const client = {
        from(table) {
            return {
                select() {
                    return {
                        async maybeSingle() {
                            return table === 'colipets_sync_owner'
                                ? { data: { user_id: 'other-user' }, error: null }
                                : { data: { data: { taller_pt_vla: [] } }, error: null };
                        }
                    };
                }
            };
        }
    };
    const loadUserSnapshot = new Function(
        'client',
        `${snapshotDeclaration}\nreturn loadUserSnapshot;`
    )(client);

    await assert.rejects(
        loadUserSnapshot({ id: 'unauthorized-user' }),
        /aún no está autorizada para sincronizar/
    );
});

test('sync retries instead of applying a snapshot older than local edits', async () => {
    let localState = { taller_pt_vla: [{ codigo: 'QA-PT', costo: 0 }] };
    let requestCount = 0;
    let savedState;
    const statuses = [];
    const client = {
        async rpc(name, { p_data }) {
            assert.equal(name, 'sync_colipets_app_state');
            requestCount += 1;
            if (requestCount === 1) {
                localState = { taller_pt_vla: [{ codigo: 'QA-PT', costo: 900 }] };
            }
            return {
                data: [{ data: structuredClone(p_data), updated_at: '2026-12-09T12:00:00Z' }],
                error: null
            };
        }
    };
    const collectLocalState = () => structuredClone(localState);
    const stableValue = value => JSON.stringify(value);
    const mergeState = (local, cloud, cloudIsAuthoritative) => ({
        ...local,
        ...cloud,
        taller_pt_vla: cloudIsAuthoritative ? cloud.taller_pt_vla : local.taller_pt_vla
    });
    const syncNow = new Function(
        'currentUserId',
        'client',
        'setSyncStatus',
        'collectLocalState',
        'stableValue',
        'mergeState',
        'storeLocalState',
        `${syncNowDeclaration}\nreturn syncNow;`
    )(
        'qa-owner',
        client,
        message => statuses.push(message),
        collectLocalState,
        stableValue,
        mergeState,
        state => { savedState = state; localState = structuredClone(state); }
    );

    await syncNow();

    assert.equal(requestCount, 2);
    assert.equal(savedState.taller_pt_vla[0].costo, 900);
    assert.equal(localState.taller_pt_vla[0].costo, 900);
    assert.match(statuses.at(-1), /^Sincronizado/);
});

test('closed balances and their movements cannot be edited or removed', () => {
    const closedBalance = { period: '2026-11', recaudo: 1200, fondoSiguiente: 900 };
    const closedMovement = { id: 'm-1', type: 'venta', fecha: '2026-11-18', valor: 1200 };
    const unchanged = () => ledgerRules.assertClosedPeriodIntegrity(
        [closedMovement],
        [closedMovement],
        [closedBalance],
        [closedBalance]
    );

    assert.equal(unchanged(), true);
    assert.throws(() => ledgerRules.assertClosedPeriodIntegrity(
        [closedMovement],
        [{ ...closedMovement, void: true }],
        [closedBalance],
        [closedBalance]
    ), /movimientos de 2026-11/);
    assert.throws(() => ledgerRules.assertClosedPeriodIntegrity(
        [closedMovement],
        [],
        [closedBalance],
        [closedBalance]
    ), /movimientos de 2026-11/);
    assert.throws(() => ledgerRules.assertClosedPeriodIntegrity(
        [closedMovement],
        [{ id: 'm-2', type: 'venta', fecha: '2026-11-20', valor: 400 }],
        [closedBalance],
        [closedBalance]
    ), /movimientos de 2026-11/);
    assert.throws(() => ledgerRules.assertClosedPeriodIntegrity(
        [closedMovement],
        [closedMovement],
        [closedBalance],
        []
    ), /balance cerrado de 2026-11/);
    assert.equal(ledgerRules.assertClosedPeriodIntegrity(
        [closedMovement],
        [closedMovement],
        [closedBalance],
        [{ ...closedBalance, reportSnapshot: { stockValue: 500 } }]
    ), true);
    assert.throws(() => ledgerRules.assertClosedPeriodIntegrity(
        [closedMovement],
        [closedMovement],
        [{ ...closedBalance, reportSnapshot: { stockValue: 500 } }],
        [{ ...closedBalance, reportSnapshot: { stockValue: 600 } }]
    ), /balance cerrado de 2026-11/);
});

test('balance snapshots merge by period without duplicating closed months', () => {
    const snapshot = { period: '2026-12', recaudo: 29000, reportSnapshot: { stockValue: 62400 } };
    const merged = mergeHelpers.mergeValue(
        [snapshot],
        [{ period: '2026-12', recaudo: 29000 }],
        'colipets_balance_monthly_v1'
    );

    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0].reportSnapshot, snapshot.reportSnapshot);
});

test('cost settings storage key is included in client merge and generic Supabase state sync', () => {
    const key = 'taller_config_v1';
    const local = { fondoInicial: 100, costing: { wasteRate: .10, fixedRate: .02, unitsPerMonth: 0 } };
    const cloud = { fondoInicial: 50, costing: { fixedRate: .03, fixedMonthly: 900000 } };
    const merged = mergeHelpers.mergeValue(local, cloud, key);
    assert.deepEqual(merged, { fondoInicial: 50, costing: { wasteRate: .10, fixedRate: .03, unitsPerMonth: 0, fixedMonthly: 900000 } });
    assert.match(source, /key\.startsWith\('taller_'\)/);
    assert.match(tombstoneMigration, /colipets_merge_json\(v_current, p_data\)/);
});

test('cloud tombstones discard stale local records while preserving unrelated records', () => {
    const tombstones = [
        { id: 'taller_movimientos_v1:deleted-movement', key: 'taller_movimientos_v1', identity: 'deleted-movement' },
        { id: 'colipets_cost_records_v1:deleted-cost', key: 'colipets_cost_records_v1', identity: 'deleted-cost' },
        { id: 'taller_pt_vla:QAPT20261209', key: 'taller_pt_vla', identity: 'QAPT20261209' }
    ];
    const merged = mergeHelpers.mergeState({
        taller_movimientos_v1: [{ id: 'deleted-movement' }, { id: 'live-movement' }],
        colipets_cost_records_v1: [{ id: 'deleted-cost' }, { id: 'live-cost' }],
        taller_pt_vla: [{ codigo: 'QAPT20261209' }, { codigo: 'LIVE-PT' }]
    }, {
        colipets_sync_tombstones_v1: tombstones
    });

    assert.deepEqual(merged.taller_movimientos_v1, [{ id: 'live-movement' }]);
    assert.deepEqual(merged.colipets_cost_records_v1, [{ id: 'live-cost' }]);
    assert.deepEqual(merged.taller_pt_vla, [{ codigo: 'LIVE-PT' }]);
    assert.deepEqual(merged.colipets_sync_tombstones_v1, tombstones);
});

test('Postgres sync filters all cleaned QA identities using persistent tombstones', () => {
    const cleanupEntries = [...tombstoneMigration.matchAll(
        /\('(taller_movimientos_v1|taller_pt_vla|colipets_cost_records_v1)', '([^']+)'\)/g
    )];
    const movementEntries = cleanupEntries.filter(([, key]) => key === 'taller_movimientos_v1');

    assert.equal(movementEntries.length, 28);
    assert.equal(cleanupEntries.length, 30);
    assert.match(tombstoneMigration, /create or replace function public\.colipets_filter_deleted_records/);
    assert.match(
        tombstoneMigration,
        /public\.colipets_filter_deleted_records\(\s*public\.colipets_merge_json\(v_current, p_data\)\s*\)/
    );
    assert.match(tombstoneMigration, /grant execute on function public\.sync_colipets_app_state\(jsonb\) to authenticated/);
});

test('only the first open period accepts dated movements', () => {
    const closedPeriods = ['2026-11'];

    assert.equal(ledgerRules.assertMovementPeriod('2026-12-09', '2026-12', closedPeriods), true);
    assert.throws(() => ledgerRules.assertMovementPeriod('2026-11-30', '2026-12', closedPeriods), /2026-11 ya está cerrado/);
    assert.throws(() => ledgerRules.assertMovementPeriod('2026-10-31', '2026-12', closedPeriods), /Solo se permiten movimientos/);
    assert.throws(() => ledgerRules.assertMovementPeriod('2027-01-01', '2026-12', closedPeriods), /Solo se permiten movimientos/);
});

test('voiding an open-period operation cancels its linked effects and records its reason', () => {
    const sourceMovements = [
        { id: 'purchase', type: 'compraMP', fecha: '2026-12-08', codigo: 'MP-1', cantidad: 2, valor: 100, operationId: 'purchase-op' },
        { id: 'payment', type: 'cashOut', fecha: '2026-12-08', ref: 'purchase', valor: 100, operationId: 'purchase-op' }
    ];
    const result = ledgerRules.prepareVoid(sourceMovements, 'purchase', {
        openPeriod: '2026-12',
        closedPeriods: ['2026-11'],
        voidDate: '2026-12-09',
        reason: 'Captura duplicada',
        createId: () => 'void-1'
    });

    assert.deepEqual(result.slice(0, 2).map(item => item.void), [true, true]);
    assert.deepEqual(result.slice(0, 2).map(item => item.voidReason), ['Captura duplicada', 'Captura duplicada']);
    assert.deepEqual(result[2], {
        id: 'void-1',
        type: 'anulacion',
        detalle: 'Anulación de compraMP: Captura duplicada',
        ref: 'purchase',
        originalMovementId: 'purchase',
        originalDate: '2026-12-08',
        originalType: 'compraMP',
        reversedMovementIds: ['purchase', 'payment'],
        motivo: 'Captura duplicada',
        fecha: '2026-12-09',
        valor: 0,
        void: false
    });
    assert.deepEqual(sourceMovements.map(item => item.void), [undefined, undefined]);
});

test('closed-period voids and operations with unresolved dependents remain unchanged', () => {
    const closedMovement = { id: 'sale', type: 'venta', fecha: '2026-11-20', valor: 500, cantidad: 1 };
    const closedSource = [closedMovement];
    assert.throws(() => ledgerRules.prepareVoid(closedSource, 'sale', {
        openPeriod: '2026-12',
        closedPeriods: ['2026-11'],
        voidDate: '2026-12-09',
        reason: 'Error',
        createId: () => 'must-not-be-created'
    }), /2026-11 ya está cerrado/);
    assert.deepEqual(closedSource, [closedMovement]);

    assert.throws(() => ledgerRules.prepareVoid([
        { id: 'sale', type: 'venta', fecha: '2026-12-08', operationId: 'sale-op' },
        { id: 'refund', type: 'devolucion_venta', fecha: '2026-12-09', ref: 'sale', operationId: 'refund-op' }
    ], 'sale', {
        openPeriod: '2026-12',
        closedPeriods: [],
        voidDate: '2026-12-09',
        reason: 'Registro incorrecto',
        createId: () => 'must-not-be-created'
    }), /operaciones dependientes/);
});

test('closed-period validation rejects a replacement that removes protected movements', () => {
    const closedMovement = { id: 'm-1', type: 'venta', fecha: '2026-11-18', valor: 1200 };
    const closedBalance = { period: '2026-11', recaudo: 1200 };

    assert.throws(() => ledgerRules.assertClosedPeriodIntegrity(
        [closedMovement],
        [],
        [closedBalance],
        [closedBalance]
    ), /movimientos de 2026-11/);
    assert.equal(ledgerRules.assertClosedPeriodIntegrity(
        [closedMovement],
        [closedMovement, { id: 'm-2', type: 'venta', fecha: '2026-12-01', valor: 300 }],
        [closedBalance],
        [closedBalance]
    ), true);
});

test('consignment status is derived from live settlement entries without rewriting delivery history', () => {
    const delivery = { id: 'delivery-1', type: 'consignacion_entrega', fecha: '2026-11-20', estado: 'Pagada' };
    const voidedSettlement = { id: 'settlement-1', type: 'consignacion_pago', ref: delivery.id, void: true };

    assert.equal(ledgerRules.consignmentStatus(delivery, [voidedSettlement]), 'Pendiente');
    assert.equal(ledgerRules.consignmentStatus(delivery, [{ ...voidedSettlement, void: false }]), 'Pagada');
    assert.equal(ledgerRules.consignmentStatus({ ...delivery, estado: 'Pendiente' }, []), 'Pendiente');
});
