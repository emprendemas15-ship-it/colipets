const assert = require('node:assert/strict');
const test = require('node:test');
const ledger = require('../src/ledger-rules.js');

test('quote totals use rounded unit prices consistently', () => {
    const cost = 125000;
    const margin = 0.30;
    const quantity = 2;
    const unit = Math.round(cost * (1 + margin));
    const total = Math.round(unit * quantity);
    assert.equal(unit, 162500);
    assert.equal(total, 325000);

    const areaFactor = 0.25;
    const specialCost = Math.round(cost * areaFactor);
    const specialUnit = Math.round(specialCost * (1 + margin));
    assert.equal(specialCost, 31250);
    assert.equal(specialUnit, 40625);
    assert.equal(Math.round(specialUnit * 3), 121875);
});

test('piel de conejo 50 x 50 reproduces the Excel area and rounding method', () => {
    const rabbitSkin = {
        codigo: 'TEPCO',
        detalle: 'TELA PIEL DE CONEJO',
        precio: 12500,
        largo: 1,
        ancho: 1.2,
        unidad: 'Metros'
    };

    const rawCost = ledger.areaMaterialCost(rabbitSkin, 50, 50, 1);
    assert.equal(rawCost, 12500 * (2500 / 10000));
    assert.equal(Math.round(rawCost), 3125);

    const directCost = rawCost;
    const wasteCost = directCost * 0.02;
    const fixedCost = directCost * 0.02;
    const totalCost = directCost + wasteCost + fixedCost;
    assert.equal(Math.round(wasteCost), 63);
    assert.equal(Math.round(fixedCost), 63);
    assert.equal(Math.round(totalCost), 3250);
    assert.equal(Math.round(totalCost / 0.70), 4643);
    assert.equal(Math.round(totalCost / 0.60), 5417);

    const changedPrice = { ...rabbitSkin, precio: 15000 };
    const originalRecord = { totalCost: Math.round(totalCost), wholesalePrice: Math.round(totalCost / 0.70), publicPrice: Math.round(totalCost / 0.60) };
    const changedCost = ledger.areaMaterialCost(changedPrice, 50, 50, 1);
    assert.equal(Math.round(changedCost), 3750);
    assert.equal(originalRecord.totalCost, 3250);
    assert.equal(originalRecord.wholesalePrice, 4643);
    assert.equal(originalRecord.publicPrice, 5417);
});

test('fabric, foam, and mesh materials use their Excel-compatible area bases', () => {
    const fabric = { codigo: 'TEPCO', detalle: 'TELA PIEL DE CONEJO', largo: 1, ancho: 1.2, unidad: 'Metros', precio: 12500 };
    const foam = { codigo: 'ESPUMA', detalle: 'ESPUMA', largo: 1, ancho: 2, unidad: 'Metros', precio: 64400 };
    const mesh = { codigo: 'MALL', detalle: 'MALLA', largo: 1, ancho: 12, unidad: 'Metros', precio: 15000 };

    assert.deepEqual(ledger.normalizeBaseDimensionsCm(fabric), { lengthCm: 100, widthCm: 100 });
    assert.deepEqual(ledger.normalizeBaseDimensionsCm(foam), { lengthCm: 100, widthCm: 200 });
    assert.deepEqual(ledger.normalizeBaseDimensionsCm(mesh), { lengthCm: 100, widthCm: 1200 });

    assert.equal(Math.round(ledger.areaMaterialCost(fabric, 50, 50, 1)), 3125);
    assert.equal(Math.round(ledger.areaMaterialCost(fabric, 50, 50, 2)), 6250);
    assert.equal(Math.round(ledger.areaMaterialCost(foam, 50, 50, 1)), 8050);
    assert.equal(Math.round(ledger.areaMaterialCost(mesh, 25, 30, 1)), 94);
});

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

test('production requirements scale recipe areas and components by the batch size', () => {
    const costRecord = {
        materials: [
            { codigo: 'FAB-1', width: 25, length: 40, quantity: 2 },
            { codigo: 'FAB-1', width: 10, length: 10, quantity: 1 }
        ],
        closureCode: 'ZIP-1',
        closureQuantity: 30,
        cottonCode: 'FILL-1',
        cottonQuantity: 50,
        sliderCode: '',
        sliderQuantity: 0
    };
    const materials = [
        { codigo: 'FAB-1', detalle: 'Tela', ancho: 100, largo: 100 },
        { codigo: 'ZIP-1', detalle: 'Cierre' },
        { codigo: 'FILL-1', detalle: 'Relleno' }
    ];

    assert.deepEqual(
        ledger.productionMaterialRequirements(costRecord, 3, materials),
        [
            { codigo: 'FAB-1', detalle: 'Tela', cantidad: 0.63 },
            { codigo: 'ZIP-1', detalle: 'Cierre', cantidad: 90 },
            { codigo: 'FILL-1', detalle: 'Relleno', cantidad: 150 }
        ]
    );
});

test('production recipe subtracts only a matching retal area and rejects invalid stock references', () => {
    const costRecord = {
        materials: [{ codigo: 'FAB-1', width: 25, length: 40, quantity: 2 }],
        closureQuantity: 0,
        cottonQuantity: 0,
        sliderQuantity: 0
    };
    const materials = [{ codigo: 'FAB-1', detalle: 'Tela', ancho: 100, largo: 100 }];

    assert.deepEqual(
        ledger.productionMaterialRequirements(
            costRecord,
            2,
            materials,
            { materialCode: 'FAB-1', usedAreaCm2: 1000 }
        ),
        [{ codigo: 'FAB-1', detalle: 'Tela', cantidad: 0.2 }]
    );
    assert.throws(
        () => ledger.productionMaterialRequirements(costRecord, 2, materials, {
            materialCode: 'OTHER',
            usedAreaCm2: 1000
        }),
        /no coincide/
    );
    assert.throws(
        () => ledger.productionMaterialRequirements(costRecord, 2, materials, {
            materialCode: 'FAB-1',
            usedAreaCm2: 3000
        }),
        /no coincide/
    );
    assert.throws(
        () => ledger.productionMaterialRequirements(costRecord, 2, [
            { ...materials[0], archived: true }
        ]),
        /no existe o está archivada/
    );
    assert.throws(
        () => ledger.productionMaterialRequirements(costRecord, 2, [
            { ...materials[0], ancho: 0 }
        ]),
        /dimensiones base válidas/
    );
});

test('isolated cost modes keep pre-elaborated stock separate from fabrication consumption', () => {
    const costRecord = {
        materials: [{ codigo: 'FAB-1', width: 20, length: 20, quantity: 1 }],
        closureQuantity: 0,
        cottonQuantity: 0,
        sliderQuantity: 0
    };
    const materials = [{ codigo: 'FAB-1', detalle: 'Tela', ancho: 100, largo: 100 }];
    const requirements = ledger.productionMaterialRequirements(costRecord, 2, materials);
    assert.deepEqual(requirements, [{ codigo: 'FAB-1', detalle: 'Tela', cantidad: 0.08 }]);

    const movements = [
        { id: 'mp-purchase', type: 'compraMP', codigo: 'FAB-1', cantidad: 1, fecha: '2026-12-01' },
        { id: 'own-entry', type: 'entradaPT', codigo: 'PT-1', cantidad: 2, tipo: 'fabricado',
            inventoryMode: 'fabricado', inventoryOrigin: 'fabricacion_propia',
            operationId: 'own-batch', fecha: '2026-12-02' },
        { id: 'own-consume', type: 'consumoMP', codigo: 'FAB-1', cantidad: 0.08,
            operationId: 'own-batch', fecha: '2026-12-02' },
        { id: 'ready-entry', type: 'entradaPT', codigo: 'PT-1', cantidad: 3, tipo: 'fabricado',
            inventoryMode: 'elaborado', inventoryOrigin: 'producto_ya_elaborado',
            operationId: 'ready-entry', fecha: '2026-12-03' }
    ];

    assert.equal(ledger.productStockAt(movements, 'PT-1', '2026-12-31'), 5);
    assert.equal(ledger.materialStockAt(movements, 'FAB-1', '2026-12-31'), 0.92);
    assert.equal(requirements[0].cantidad <= ledger.materialStockAt(movements, 'FAB-1', '2026-12-02'), true);

    const insufficient = ledger.materialStockAt([
        { type: 'compraMP', codigo: 'FAB-1', cantidad: 0.04, fecha: '2026-12-01' }
    ], 'FAB-1', '2026-12-02');
    assert.equal(requirements[0].cantidad <= insufficient, false);

    const voidReady = ledger.prepareVoid(movements, 'ready-entry', {
        openPeriod: '2026-12',
        closedPeriods: [],
        voidDate: '2026-12-04',
        reason: 'Prueba aislada producto elaborado',
        createId: () => 'void-ready'
    });
    assert.equal(ledger.productStockAt(voidReady, 'PT-1', '2026-12-31'), 2);
    assert.equal(ledger.materialStockAt(voidReady, 'FAB-1', '2026-12-31'), 0.92);

    const voidOwn = ledger.prepareVoid(movements, 'own-entry', {
        openPeriod: '2026-12',
        closedPeriods: [],
        voidDate: '2026-12-04',
        reason: 'Prueba aislada fabricación propia',
        createId: () => 'void-own'
    });
    assert.equal(ledger.productStockAt(voidOwn, 'PT-1', '2026-12-31'), 3);
    assert.equal(ledger.materialStockAt(voidOwn, 'FAB-1', '2026-12-31'), 1);
});

test('voiding a production operation restores both finished product and raw-material stock', () => {
    const movements = [
        { id: 'purchase', type: 'compraMP', codigo: 'FAB-1', cantidad: 1, fecha: '2026-12-01' },
        { id: 'entry', type: 'entradaPT', codigo: 'PT-1', cantidad: 2, operationId: 'batch-1', fecha: '2026-12-02' },
        { id: 'consume', type: 'consumoMP', codigo: 'FAB-1', cantidad: 0.4, operationId: 'batch-1', fecha: '2026-12-02' }
    ];
    const result = ledger.prepareVoid(movements, 'entry', {
        openPeriod: '2026-12',
        closedPeriods: [],
        voidDate: '2026-12-03',
        reason: 'Prueba de reversión',
        createId: () => 'void-1'
    });

    assert.equal(ledger.productStockAt(movements, 'PT-1', '2026-12-31'), 2);
    assert.equal(ledger.materialStockAt(movements, 'FAB-1', '2026-12-31'), 0.6);
    assert.equal(ledger.productStockAt(result, 'PT-1', '2026-12-31'), 0);
    assert.equal(ledger.materialStockAt(result, 'FAB-1', '2026-12-31'), 1);
    assert.equal(result.find(item => item.id === 'entry').void, true);
    assert.equal(result.find(item => item.id === 'consume').void, true);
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
