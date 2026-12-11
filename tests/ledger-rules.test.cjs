const assert = require('node:assert/strict');
const test = require('node:test');
const ledger = require('../src/ledger-rules.js');

test('finished-product stock and available stock reconcile through consignments and returns', () => {
    const movements = [
        { id: 'entry', type: 'entradaPT', codigo: 'PT-1', cantidad: 10, fecha: '2026-12-01' },
        { id: 'sale', type: 'venta', codigo: 'PT-1', cantidad: 2, fecha: '2026-12-02' },
        { id: 'credit', type: 'credito', codigo: 'PT-1', cantidad: 3, fecha: '2026-12-03' },
        { id: 'delivery', type: 'consignacion_entrega', codigo: 'PT-1', cantidad: 4, fecha: '2026-12-04' },
        { id: 'settlement', type: 'consignacion_pago', ref: 'delivery', codigo: 'PT-1', cantidad: 4, fecha: '2026-12-11' },
        { id: 'return', type: 'devolucion_venta_reintegro', ref: 'sale', codigo: 'PT-1', cantidad: 1, fecha: '2026-12-12' },
        { id: 'void-entry', type: 'entradaPT', codigo: 'PT-1', cantidad: 100, fecha: '2026-12-12', void: true }
    ];

    const stockBeforeSettlement = ledger.productStockAt(movements, 'PT-1', '2026-12-10');
    assert.equal(stockBeforeSettlement, 5);
    assert.equal(ledger.consignedStockAt(movements, 'PT-1', '2026-12-10'), 4);
    assert.equal(stockBeforeSettlement - ledger.consignedStockAt(movements, 'PT-1', '2026-12-10'), 1);

    const stockAfterSettlement = ledger.productStockAt(movements, 'PT-1', '2026-12-11');
    assert.equal(stockAfterSettlement, 1);
    assert.equal(ledger.consignedStockAt(movements, 'PT-1', '2026-12-11'), 0);
    assert.equal(stockAfterSettlement, 1);

    assert.equal(ledger.productStockAt(movements, 'PT-1', '2026-12-12'), 2);
});

test('raw-material stock includes purchases, consumption, and physical adjustments once', () => {
    const movements = [
        { type: 'compraMP', codigo: 'MP-1', cantidad: 20, fecha: '2026-12-01' },
        { type: 'consumoMP', codigo: 'MP-1', cantidad: 5, fecha: '2026-12-02' },
        { type: 'ajusteMP', codigo: 'MP-1', cantidad: -2, fecha: '2026-12-03', conteoFisico: true },
        { type: 'consumoMP', codigo: 'MP-1', cantidad: 50, fecha: '2026-12-04', void: true }
    ];

    assert.equal(ledger.materialStockAt(movements, 'MP-1', '2026-12-31'), 13);
    assert.equal(ledger.materialStockAt(movements, 'MP-1', '2026-12-02'), 15);
});

test('credit and consignment receivables respect client, void, and historical cut-off', () => {
    const movements = [
        { id: 'credit-a', type: 'credito', cliente: 'Ana', valor: 1000, fecha: '2026-12-01' },
        { id: 'credit-b', type: 'credito', cliente: 'Beto', valor: 500, fecha: '2026-12-02' },
        { type: 'abono', cliente: 'Ana', valor: 200, fecha: '2026-12-03' },
        { type: 'devolucion', cliente: 'Ana', valor: 100, fecha: '2026-12-04' },
        { id: 'delivery-pending', type: 'consignacion_entrega', cliente: 'Ana', valor: 400, fecha: '2026-12-05' },
        { id: 'delivery-paid', type: 'consignacion_entrega', cliente: 'Ana', valor: 300, fecha: '2026-12-06' },
        { type: 'consignacion_pago', ref: 'delivery-paid', cliente: 'Ana', valor: 300, fecha: '2026-12-08' },
        { id: 'credit-void', type: 'credito', cliente: 'Ana', valor: 900, fecha: '2026-12-08', void: true },
        { type: 'consignacion_devolucion', ref: 'delivery-pending', cliente: 'Ana', valor: 400, fecha: '2026-12-20' }
    ];

    assert.equal(ledger.creditBalanceAt(movements, 'Ana', '2026-12-10'), 700);
    assert.equal(ledger.receivableAt(movements, '2026-12-10', 'Ana'), 1100);
    assert.equal(ledger.receivableAt(movements, '2026-12-10'), 1600);
    assert.equal(ledger.receivableAt(movements, '2026-12-31', 'Ana'), 700);
});

test('a partially paid credit return cancels debt and refunds only the amount already collected', () => {
    const movements = [
        { id: 'credit', type: 'credito', cliente: 'QA', valor: 21957, cantidad: 1, fecha: '2026-12-10' },
        { id: 'advance', type: 'abono', cliente: 'QA', valor: 10000, medio: 'Efectivo', fecha: '2026-12-10' },
        { id: 'return', type: 'devolucion_credito', ref: 'credit', cliente: 'QA', valor: 21957, deudaAplicada: 11957, cantidad: 1, fecha: '2026-12-10' },
        { id: 'refund', type: 'cashOut', ref: 'credit', categoria: 'devolucion_credito', valor: 10000, fecha: '2026-12-10' }
    ];

    assert.equal(ledger.creditBalanceAt(movements, 'QA', '2026-12-31'), 0);
    assert.equal(ledger.receivableAt(movements, '2026-12-31', 'QA'), 0);

    const balance = ledger.calculateMonthlyBalance(movements, '2026-12', [], {}, { fondoInicial: 0 }, []);
    assert.equal(balance.creditos, 21957);
    assert.equal(balance.abonos, 10000);
    assert.equal(balance.devoluciones, 11957);
    assert.equal(balance.pagos, 10000);
    assert.equal(balance.cajaFinal, 0);
    assert.equal(balance.cartera, 0);
});

test('monthly balance reconciles collections, refunds, payables, and pending consignments', () => {
    const movements = [
        { id: 'sale', type: 'venta', codigo: 'PT-1', detalle: 'Producto', cantidad: 2, precio: 1000, descuento: 0, costoUnit: 400, valor: 2000, medio: 'Efectivo', fecha: '2026-12-02' },
        { id: 'credit', type: 'credito', codigo: 'PT-1', detalle: 'Producto', cantidad: 1, precio: 1200, costoUnit: 500, valor: 1200, cliente: 'Ana', fecha: '2026-12-03' },
        { id: 'advance', type: 'abono', cliente: 'Ana', valor: 300, medio: 'Transferencia', fecha: '2026-12-04' },
        { id: 'delivery-open', type: 'consignacion_entrega', codigo: 'PT-1', cliente: 'Beto', cantidad: 2, valor: 1400, fecha: '2026-12-05' },
        { id: 'delivery-paid', type: 'consignacion_entrega', codigo: 'PT-1', cliente: 'Caro', cantidad: 1, valor: 700, fecha: '2026-12-06' },
        { id: 'settlement', type: 'consignacion_pago', ref: 'delivery-paid', codigo: 'PT-1', cliente: 'Caro', cantidad: 1, valor: 700, medio: 'Consignación', fecha: '2026-12-07' },
        { id: 'refund', type: 'devolucion_venta', ref: 'sale', codigo: 'PT-1', cantidad: 1, valor: 100, fecha: '2026-12-08' },
        { id: 'refund-cash', type: 'cashOut', ref: 'sale', categoria: 'devolucion_venta', valor: 100, fecha: '2026-12-08' },
        { id: 'purchase', type: 'compraMP', codigo: 'MP-1', detalle: 'Tela', cantidad: 5, valor: 500, pagado: 200, fecha: '2026-12-09' },
        { id: 'purchase-cash', type: 'cashOut', ref: 'purchase', valor: 200, fecha: '2026-12-09' },
        { id: 'expense', type: 'gasto', detalle: 'Servicios', categoria: 'servicios', valor: 100, pagado: 100, fecha: '2026-12-10' },
        { id: 'expense-cash', type: 'cashOut', ref: 'expense', valor: 100, fecha: '2026-12-10' }
    ];
    const balance = ledger.calculateMonthlyBalance(
        movements,
        '2026-12',
        [],
        {},
        { fondoInicial: 1000 },
        []
    );

    assert.equal(balance.estado, 'OK - PUEDE CONTINUAR');
    assert.equal(balance.incompleteCount, 0);
    assert.equal(balance.efectivo, 2000);
    assert.equal(balance.transferencias, 300);
    assert.equal(balance.otros, 700);
    assert.equal(balance.recaudo, 3000);
    assert.equal(balance.disponible, 4000);
    assert.equal(balance.pagos, 400);
    assert.equal(balance.cajaFinal, 3600);
    assert.equal(balance.retiro, 600);
    assert.equal(balance.fondoSiguiente, 3000);
    assert.equal(balance.creditos, 1200);
    assert.equal(balance.abonos, 300);
    assert.equal(balance.devoluciones, 0);
    assert.equal(balance.cartera, 2300);
    assert.equal(balance.comprasMP, 500);
    assert.equal(balance.gastos, 100);
    assert.equal(balance.paymentRows.length, 3);
});

test('monthly balance blocks incomplete movements and excludes physical counts from cash totals', () => {
    const movements = [
        { id: 'sale-invalid', type: 'venta', codigo: 'PT-1', detalle: 'Producto', cantidad: 1, precio: 100, descuento: 0, valor: 100, medio: 'Otro', fecha: '2026-12-02' },
        { id: 'count', type: 'ajustePT', codigo: 'PT-1', cantidad: 5, valor: 0, conteoFisico: true, fecha: '2026-12-03' },
        { id: 'cash', type: 'cashOut', valor: 50, fecha: '2026-12-04' }
    ];
    const balance = ledger.calculateMonthlyBalance(movements, '2026-12', [], {}, { fondoInicial: 100 }, []);

    assert.equal(balance.estado, 'BLOQUEADO - REVISAR CAPTURA');
    assert.equal(balance.incompleteCount, 1);
    assert.equal(balance.recaudo, 0);
    assert.equal(balance.disponible, 100);
    assert.equal(balance.pagos, 50);
    assert.equal(balance.cajaFinal, 50);
    assert.equal(balance.rows.some(movement => movement.id === 'count'), false);
});

test('monthly balance carries forward the previous closed month fund', () => {
    const balance = ledger.calculateMonthlyBalance(
        [],
        '2027-01',
        [{ period: '2026-12', fondoSiguiente: 3000 }],
        {},
        { fondoInicial: 1000 },
        []
    );

    assert.equal(balance.fondo, 3000);
    assert.equal(balance.fondoSiguiente, 3000);
});

test('consignment active quantity is per delivery and settlement voids restore it', () => {
    const delivery = { id: 'delivery-1', type: 'consignacion_entrega', cantidad: 6, fecha: '2026-12-01' };
    const settlement = { id: 'settlement-1', type: 'consignacion_pago', ref: delivery.id, cantidad: 6, fecha: '2026-12-02', void: false };

    assert.equal(ledger.consignmentActiveQuantity(delivery, []), 6);
    assert.equal(ledger.consignmentActiveQuantity(delivery, [settlement]), 0);
    assert.equal(ledger.consignmentStatus(delivery, [settlement]), 'Pagada');
    assert.equal(ledger.consignmentActiveQuantity(delivery, [{ ...settlement, void: true }]), 6);
    assert.equal(ledger.consignmentStatus(delivery, [{ ...settlement, void: true }]), 'Pendiente');
});
