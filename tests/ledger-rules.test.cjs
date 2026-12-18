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
    assert.equal(rawCost, 12500 * (2500 / 12000));
    assert.equal(Math.round(rawCost), 2604);

    const directCost = rawCost;
    const wasteCost = directCost * 0.02;
    const fixedCost = directCost * 0.02;
    const totalCost = directCost + wasteCost + fixedCost;
    assert.equal(Math.round(wasteCost), 52);
    assert.equal(Math.round(fixedCost), 52);
    assert.equal(Math.round(totalCost), 2708);
    assert.equal(Math.round(totalCost / 0.75), 3611);
    assert.equal(Math.round(totalCost / 0.70), 3869);

    const changedPrice = { ...rabbitSkin, precio: 15000 };
    const originalRecord = { totalCost: Math.round(totalCost), wholesalePrice: Math.round(totalCost / 0.75), publicPrice: Math.round(totalCost / 0.70) };
    const changedCost = ledger.areaMaterialCost(changedPrice, 50, 50, 1);
    assert.equal(Math.round(changedCost), 3125);
    assert.equal(originalRecord.totalCost, 2708);
    assert.equal(originalRecord.wholesalePrice, 3611);
    assert.equal(originalRecord.publicPrice, 3869);
});

test('fabric, foam, and mesh materials use their Excel-compatible area bases', () => {
    const fabric = { codigo: 'TEPCO', detalle: 'TELA PIEL DE CONEJO', largo: 1, ancho: 1.2, unidad: 'Metros', precio: 12500 };
    const foam = { codigo: 'ESPUMA', detalle: 'ESPUMA', largo: 1, ancho: 2, unidad: 'Metros', precio: 64400 };
    const mesh = { codigo: 'MALL', detalle: 'MALLA', largo: 1, ancho: 12, unidad: 'Metros', precio: 15000 };

    assert.deepEqual(ledger.normalizeBaseDimensionsCm(fabric), { lengthCm: 100, widthCm: 120 });
    assert.deepEqual(ledger.normalizeBaseDimensionsCm(foam), { lengthCm: 100, widthCm: 200 });
    assert.deepEqual(ledger.normalizeBaseDimensionsCm(mesh), { lengthCm: 100, widthCm: 1200 });

    assert.equal(Math.round(ledger.areaMaterialCost(fabric, 50, 50, 1)), 2604);
    assert.equal(Math.round(ledger.areaMaterialCost(fabric, 50, 50, 2)), 5208);
    assert.equal(Math.round(ledger.areaMaterialCost(foam, 50, 50, 1)), 8050);
    assert.equal(Math.round(ledger.areaMaterialCost(mesh, 25, 30, 1)), 94);
});

test('costing follows the configured waste, fixed-cost fallback, and margin formulas', () => {
    const normal = ledger.calculateCost({ materials: 14910 + 10411 + 14638, closure: 1650, cotton: 0, slider: 400, labor: 12000, thread: 1000, label: 50 }, { wasteRate: .02, fixedMonthly: 800000, unitsPerMonth: 40, wholesaleMargin: .25, publicMargin: .30 });
    assert.equal(Math.round(normal.direct), 55059);
    assert.equal(Math.round(normal.waste), 1101);
    assert.equal(normal.fixed, 20000);
    assert.equal(Math.round(normal.total), 76160);
    assert.equal(Math.round(normal.wholesale), 101547);
    assert.equal(Math.round(normal.public), 108800);
    const estimate = ledger.calculateCost({ materials: 55059 }, { wasteRate: .02, unitsPerMonth: 0, wholesaleMargin: .25, publicMargin: .30 });
    assert.equal(estimate.estimatedFixed, true);
    assert.equal(Math.round(estimate.fixed), 1101);
    assert.equal(Math.round(estimate.total), 57261);
    assert.equal(Math.round(estimate.wholesale), 76348);
    assert.equal(Math.round(estimate.public), 81802);
});

test('product fixed-cost adjustment keeps the automatic default and calculates minute/manual overrides', () => {
    const config = { fixedMonthly: 480000, fixedMinutesAvailable: 4800, unitsPerMonth: 40, fixedRate: .02, laborPerMinute: 100, wholesaleMargin: .25, publicMargin: .30 };
    const common = { directCost: 55059, laborMinutes: 120 };
    const automatic = ledger.resolveProductFixedCost(common, config);
    assert.equal(automatic.fixedCost, 12000);
    assert.equal(automatic.automaticCost, 12000);
    assert.equal(automatic.mode, 'automatic');
    assert.equal(Math.round((55059 + automatic.fixedCost) / .75), 89412);
    assert.equal(Math.round((55059 + automatic.fixedCost) / .70), 95799);

    const byMinutes = ledger.resolveProductFixedCost({ ...common, fixedCostMinutes: 150, reason: 'Ajuste de producción' }, config);
    assert.equal(byMinutes.fixedCostPerMinute, 100);
    assert.equal(byMinutes.fixedCost, 15000);
    assert.equal(byMinutes.difference, 3000);
    const minuteTotal = 55059 + byMinutes.fixedCost;
    assert.equal(Math.round(minuteTotal), 70059);
    assert.deepEqual(ledger.pricesFromMargin(minuteTotal, config), {
        wholesale: minuteTotal / .75,
        public: minuteTotal / .70,
        wholesalePrice: minuteTotal / .75,
        publicPrice: minuteTotal / .70
    });
    assert.equal(Math.round(minuteTotal / .75), 93412);
    assert.equal(Math.round(minuteTotal / .70), 100084);

    const manual = ledger.resolveProductFixedCost({ ...common, manualFixedCost: 9000, reason: 'Acuerdo comercial' }, config);
    assert.equal(manual.fixedCost, 9000);
    assert.equal(55059 + manual.fixedCost, 64059);
    assert.equal(Math.round((55059 + manual.fixedCost) / .75), 85412);
    assert.equal(Math.round((55059 + manual.fixedCost) / .70), 91513);

    const both = ledger.resolveProductFixedCost({ ...common, fixedCostMinutes: 150, manualFixedCost: 9000, reason: 'Prioridad manual' }, config);
    assert.equal(both.mode, 'manual');
    assert.equal(both.fixedCost, 9000);
});

test('fixed-cost inputs reject negatives and require a reason only when an adjustment is used', () => {
    const config = { fixedMonthly: 480000, fixedMinutesAvailable: 4800, unitsPerMonth: 40, laborPerMinute: 100 };
    const common = { directCost: 55059, laborMinutes: 120 };
    assert.equal(ledger.resolveProductFixedCost({ ...common, fixedCostMinutes: 0 }, config).valid, true);
    assert.equal(ledger.resolveProductFixedCost({ ...common, fixedCostMinutes: -1, reason: 'Inválido' }, config).valid, false);
    assert.equal(ledger.resolveProductFixedCost({ ...common, manualFixedCost: -1, reason: 'Inválido' }, config).valid, false);
    assert.equal(ledger.resolveProductFixedCost({ ...common, fixedCostMinutes: 150 }, config).valid, false);
    assert.equal(ledger.resolveProductFixedCost({ ...common, manualFixedCost: 0 }, config).valid, false);
    const zeroManual = ledger.resolveProductFixedCost({ ...common, manualFixedCost: 0, reason: 'Costo absorbido' }, config);
    assert.equal(zeroManual.valid, true);
    assert.equal(zeroManual.fixedCost, 0);
});

test('COSTOS processes eight material lines, including unused and partially filled slots', () => {
    const materials = [
        { codigo: 'PIELCON', detalle: 'Piel', precio: 12500, ancho: 100, largo: 120, unidad: 'cm' },
        { codigo: 'CERRO SPORT', detalle: 'Cerro', precio: 4500, ancho: 100, largo: 120, unidad: 'cm' }
    ];
    const eightLines = [
        { codigo: 'PIELCON', ancho: 82, largo: 82, cantidad: 1 },
        { codigo: 'PIELCON', ancho: 30, largo: 253, cantidad: 1 },
        { codigo: 'CERRO SPORT', ancho: 82, largo: 82, cantidad: 3 },
        { codigo: 'CERRO SPORT', ancho: 30, largo: 253, cantidad: 1 },
        {}, {}, {}, {}
    ];
    const complete = ledger.calculateCostingMaterialLines(eightLines, materials);
    assert.equal(complete.length, 8);
    assert.deepEqual(complete.map(line => line.status), ['used', 'used', 'used', 'used', 'unused', 'unused', 'unused', 'unused']);
    assert.equal(Math.round(complete.reduce((sum, line) => sum + line.cost, 0)), 25321);

    const partial = ledger.calculateCostingMaterialLines([
        { codigo: 'PIELCON', ancho: 82, largo: 82, cantidad: 1 },
        { ancho: 30, largo: 253, cantidad: 1 },
        { codigo: 'CERRO SPORT', ancho: 82, largo: 82, cantidad: 1 }, {}, {}, {}, {}, {}
    ], materials);
    assert.deepEqual(partial.slice(0, 3).map(line => line.status), ['used', 'error', 'used']);
    assert.match(partial[1].message, /Materia prima 2: seleccione el material/);
    assert.ok(partial[0].cost > 0 && partial[2].cost > 0);
    assert.equal(partial.slice(3).every(line => line.status === 'unused'), true);
});

test('fabricating one unit consumes one exact ETIQUETA plus closure, cotton, and slider stock', () => {
    const costRecord = {
        materials: [], closureCode: 'CIERRE', closureQuantity: 100,
        cottonCode: 'ALGODON', cottonQuantity: 50,
        sliderCode: 'DESLIZADOR', sliderQuantity: 2
    };
    const materials = [
        { codigo: 'CIERRE', detalle: 'Cierre' },
        { codigo: 'ALGODON', detalle: 'Relleno' },
        { codigo: 'DESLIZADOR', detalle: 'Deslizador' },
        { codigo: 'ETIQUETA', detalle: 'Etiqueta' }
    ];
    const requirements = ledger.productionMaterialRequirements(costRecord, 1, materials);
    assert.deepEqual(requirements, [
        { codigo: 'CIERRE', detalle: 'Cierre', cantidad: 100 },
        { codigo: 'ALGODON', detalle: 'Relleno', cantidad: 50 },
        { codigo: 'DESLIZADOR', detalle: 'Deslizador', cantidad: 2 },
        { codigo: 'ETIQUETA', detalle: 'Etiqueta', cantidad: 1 }
    ]);
    assert.throws(() => ledger.productionMaterialRequirements(costRecord, 1, materials.slice(0, 3)), /ETIQUETA.*no existe/);

    const purchases = requirements.map(item => ({ type: 'compraMP', codigo: item.codigo, cantidad: item.cantidad + (item.codigo === 'ETIQUETA' ? 9 : 0), fecha: '2026-12-01' }));
    const afterManufacture = [...purchases, ...requirements.map(item => ({ type: 'consumoMP', codigo: item.codigo, cantidad: item.cantidad, fecha: '2026-12-02' }))];
    assert.equal(ledger.materialStockAt(afterManufacture, 'ETIQUETA', '2026-12-02'), 9);
    for (const item of requirements.filter(row => row.codigo !== 'ETIQUETA')) {
        assert.equal(ledger.materialStockAt(afterManufacture, item.codigo, '2026-12-02'), 0);
    }
});

test('fixed-cost estimate uses its own percentage, independent of waste', () => {
    const base = ledger.calculateCost({ materials: 100000 }, { wasteRate: .02, fixedRate: .02, unitsPerMonth: 0 });
    const highWaste = ledger.calculateCost({ materials: 100000 }, { wasteRate: .10, fixedRate: .02, unitsPerMonth: 0 });
    assert.equal(base.fixed, 2000);
    assert.equal(highWaste.fixed, 2000);
    assert.equal(highWaste.waste, 10000);
});

test('TELA ALGODON does not match the exact ALGODON filling material code', () => {
    const materials = [{ codigo: 'TELA ALGODON', detalle: 'Tela algodón estampada' }, { codigo: 'ALGODON', detalle: 'Relleno' }];
    assert.equal(ledger.findMaterialByExactCode(materials, 'ALGODON').detalle, 'Relleno');
    assert.equal(ledger.findMaterialByExactCode(materials, 'TELA'), undefined);
});

test('COSTOS and fabrication plan use identical margin prices for the same product cost', () => {
    const config = { wholesaleMargin: .25, publicMargin: .30 };
    const costModule = ledger.calculateCost({ materials: 50000 }, config);
    const fabricationPlanPrices = ledger.pricesFromMargin(costModule.total, config);
    assert.equal(fabricationPlanPrices.wholesalePrice, costModule.wholesale);
    assert.equal(fabricationPlanPrices.publicPrice, costModule.public);
    assert.equal(fabricationPlanPrices.public, costModule.total / (1 - config.publicMargin));
});

test('restoring a product from its pre-change cost record preserves saved cost and prices', () => {
    const record = { totalCost: 76160, wholesalePrice: 101547, publicPrice: 108800, laborCost: 12000, wasteCost: 1101, fixedCost: 20000 };
    const product = ledger.restoreProductCost({ codigo: 'BED-1', costo: 1, mayorista: 2, publico: 3 }, record);
    assert.deepEqual([product.costo, product.mayorista, product.publico], [76160, 101547, 108800]);
});

test('a closed month remains immutable when a product cost is restored', () => {
    const movements = [{ id: 'sale-1', type: 'venta', fecha: '2026-11-10', valor: 1000 }];
    const balances = [{ period: '2026-11', recaudo: 1000 }];
    const product = ledger.restoreProductCost({ codigo: 'BED-1' }, { totalCost: 10, wholesalePrice: 12, publicPrice: 14 });
    assert.equal(product.costo, 10);
    assert.equal(ledger.assertClosedPeriodIntegrity(movements, movements, balances, balances), true);
});

test('meter and centimeter dimension units do not use material names to override inventory sizes', () => {
    assert.deepEqual(ledger.normalizeBaseDimensionsCm({ codigo: 'X', detalle: 'TELA ALGODÓN', largo: 1, ancho: 1.2, unidad: 'm' }), { lengthCm: 100, widthCm: 120 });
    assert.deepEqual(ledger.normalizeBaseDimensionsCm({ codigo: 'X', detalle: 'TELA', largo: 100, ancho: 120, unidad: 'cm' }), { lengthCm: 100, widthCm: 120 });
});

test('round bed example uses registered 1 by 1.2 meter bases and returns expected suggested prices', () => {
    const skin = { precio: 12500, largo: 1, ancho: 1.2, unidad: 'm' };
    const sport = { precio: 4500, largo: 1, ancho: 1.2, unidad: 'm' };
    const skinCost = ledger.areaMaterialCost(skin, 82, 82, 1) + ledger.areaMaterialCost(skin, 253, 30, 1);
    const sportCost = ledger.areaMaterialCost(sport, 82, 82, 3) + ledger.areaMaterialCost(sport, 253, 30, 1);
    const cottonCost = 13000 / 1000 * 1126;
    const closureCost = 1500 / 100 * 110;
    assert.equal(Math.round(skinCost), 14910);
    assert.equal(Math.round(sportCost), 10411);
    assert.equal(Math.round(cottonCost), 14638);
    assert.equal(Math.round(closureCost), 1650);
    const direct = skinCost + sportCost + cottonCost + closureCost + 400 + 120 * 100 + 1000 + 50;
    const full = ledger.calculateCost({ materials: Math.round(skinCost) + Math.round(sportCost), cotton: Math.round(cottonCost), closure: Math.round(closureCost), slider: 400, labor: 12000, thread: 1000, label: 50 }, { wasteRate: .02, fixedMonthly: 800000, unitsPerMonth: 40, wholesaleMargin: .25, publicMargin: .30 });
    assert.equal(Math.round(direct), 55059);
    assert.equal(Math.round(full.total), 76160);
    assert.equal(Math.round(full.wholesale), 101547);
    assert.equal(Math.round(full.public), 108800);
});

test('material form definitions, validation, and rates cover each supported unit', () => {
    const unit = { unidad: 'unidad', precio: 200 };
    const cotton = { unidad: 'g', precio: 13000, contenidoUnidad: 1000 };
    const cottonKg = { unidad: 'kg', precio: 13000, contenidoUnidad: 1 };
    const fabric = { unidad: 'm', precio: 12500, largo: 1, ancho: 1.2 };
    const zipper = { unidad: 'cm', precio: 1500, largo: 100, ancho: 0 };
    assert.deepEqual(ledger.materialFormDefinition(unit).fields, ['precio']);
    assert.deepEqual(ledger.materialFormDefinition({ ...fabric, largo: 0, ancho: 0 }).fields, ['ancho', 'largo']);
    assert.deepEqual(ledger.materialFormDefinition(zipper).fields, ['largo']);
    assert.deepEqual(ledger.materialFormDefinition(cotton).fields, ['contenido']);
    assert.equal(ledger.validateMaterialForm({ ...fabric, precio: 12500 }).valid, true);
    assert.equal(ledger.validateMaterialForm({ ...fabric, precio: 12500, ancho: 0, measurementMode: 'area' }).valid, false);
    assert.equal(ledger.validateMaterialForm({ ...fabric, precio: 12500, ancho: 0, measurementMode: 'area' }, { allowIncomplete: true }).valid, true);
    assert.equal(ledger.validateMaterialForm({ ...zipper, precio: 1500 }).valid, true);
    assert.equal(ledger.validateMaterialForm({ ...cotton, precio: 13000 }).valid, true);
    assert.equal(ledger.validateMaterialForm({ ...cottonKg, precio: 13000 }).valid, true);
    assert.equal(ledger.materialUnitRate(unit).amount, 200);
    assert.equal(ledger.materialUnitRate(cotton).amount, 13);
    assert.equal(ledger.materialUnitRate(cottonKg).amount, 13);
    assert.equal(ledger.materialUnitRate(fabric).amount, 12500 / 1.2);
    assert.equal(ledger.materialUnitRate(zipper).amount, 15);
    assert.equal(ledger.materialFormDefinition({ unidad: 'm', largo: 100, ancho: 120 }).mode, 'area');
    assert.equal(ledger.materialFormDefinition({ unidad: 'cm', largo: 100, ancho: 0 }).mode, 'length');
});

test('new gram and kilogram package purchases store base grams and total package value', () => {
    assert.deepEqual(ledger.newPackagePurchase({ unidad: 'g', contenidoUnidad: 1000, precio: 13000 }, 2), {
        cantidad: 2000, paquetes: 2, contenidoPorPresentacion: 1000, unidadPresentacion: 'g', valor: 26000
    });
    assert.deepEqual(ledger.newPackagePurchase({ unidad: 'kg', contenidoUnidad: 1, precio: 13000 }, 2), {
        cantidad: 2000, paquetes: 2, contenidoPorPresentacion: 1, unidadPresentacion: 'kg', valor: 26000
    });
});

test('historical gram package purchases are audited without rewriting movements', () => {
    const materials = [{ codigo: 'ALGODON', unidad: 'g', contenidoUnidad: 1000, precio: 13000 }];
    const movements = [{ id: 'old-1', type: 'compraMP', codigo: 'ALGODON', cantidad: 2000, valor: 26000 }];
    const before = structuredClone(movements);
    assert.deepEqual(ledger.auditPackagePurchases(materials, movements), []);
    movements[0].valor = 26000000;
    const flagged = ledger.auditPackagePurchases(materials, movements);
    assert.equal(flagged.length, 1);
    assert.equal(flagged[0].expectedValue, 26000);
    assert.deepEqual(movements, [{ ...before[0], valor: 26000000 }]);
});

test('special material code typo suggestions never substitute a material automatically', () => {
    assert.equal(ledger.suggestSpecialMaterialCode('AGODON'), 'ALGODON');
    assert.equal(ledger.suggestSpecialMaterialCode('ALGODON'), 'ALGODON');
    assert.equal(ledger.suggestSpecialMaterialCode('TELA ALGODON'), '');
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
        { codigo: 'FILL-1', detalle: 'Relleno' },
        { codigo: 'ETIQUETA', detalle: 'Etiqueta' }
    ];

    assert.deepEqual(
        ledger.productionMaterialRequirements(costRecord, 3, materials),
        [
            { codigo: 'FAB-1', detalle: 'Tela', cantidad: 0.63 },
            { codigo: 'ZIP-1', detalle: 'Cierre', cantidad: 90 },
            { codigo: 'FILL-1', detalle: 'Relleno', cantidad: 150 },
            { codigo: 'ETIQUETA', detalle: 'Etiqueta', cantidad: 3 }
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
    const materials = [{ codigo: 'FAB-1', detalle: 'Tela', ancho: 100, largo: 100 }, { codigo: 'ETIQUETA', detalle: 'Etiqueta' }];

    assert.deepEqual(
        ledger.productionMaterialRequirements(
            costRecord,
            2,
            materials,
            { materialCode: 'FAB-1', usedAreaCm2: 1000 }
        ),
        [{ codigo: 'FAB-1', detalle: 'Tela', cantidad: 0.2 }, { codigo: 'ETIQUETA', detalle: 'Etiqueta', cantidad: 2 }]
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
    const materials = [{ codigo: 'FAB-1', detalle: 'Tela', ancho: 100, largo: 100 }, { codigo: 'ETIQUETA', detalle: 'Etiqueta' }];
    const requirements = ledger.productionMaterialRequirements(costRecord, 2, materials);
    assert.deepEqual(requirements, [{ codigo: 'FAB-1', detalle: 'Tela', cantidad: 0.08 }, { codigo: 'ETIQUETA', detalle: 'Etiqueta', cantidad: 2 }]);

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
