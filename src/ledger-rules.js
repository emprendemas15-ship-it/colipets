(function (root, factory) {
    const rules = factory();
    if (typeof module === 'object' && module.exports) module.exports = rules;
    else root.COLIPETS_LEDGER_RULES = rules;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    function stableValue(value) {
        if (Array.isArray(value)) return value.map(stableValue);
        if (value && typeof value === 'object') {
            return Object.fromEntries(
                Object.keys(value).sort().map(key => [key, stableValue(value[key])])
            );
        }
        return value;
    }

    function serialized(value) {
        return JSON.stringify(stableValue(value));
    }

    function normalizeBaseDimensionsCm(item) {
        const rawLength = Number(item && item.largo);
        const rawWidth = Number(item && item.ancho);
        if (!Number.isFinite(rawLength) || !Number.isFinite(rawWidth) || rawLength <= 0 || rawWidth <= 0) {
            return { lengthCm: 0, widthCm: 0 };
        }
        const unit = String(item && item.unidad || '').trim().toLowerCase();
        const isMeter = /^(m|metro|metros|m\.)$/i.test(unit);
        const isCentimeter = /^(cm|cent[ií]metro|cent[ií]metros)$/i.test(unit);
        if (isMeter) {
            return { lengthCm: rawLength * 100, widthCm: rawWidth * 100 };
        }
        if (isCentimeter) return { lengthCm: rawLength, widthCm: rawWidth };
        return { lengthCm: rawLength, widthCm: rawWidth };
    }

    function calculateCost(input, config = {}) {
        const direct = Number(input.materials || 0) + Number(input.labor || 0) + Number(input.closure || 0) + Number(input.cotton || 0) + Number(input.slider || 0) + Number(input.thread || 0) + Number(input.label || 0);
        const waste = direct * Number(config.wasteRate ?? 0.02);
        const units = Number(config.unitsPerMonth || 0), fixedMonthly = Number(config.fixedMonthly ?? 800000);
        const estimatedFixed = units <= 0;
        const fixed = estimatedFixed ? direct * Number(config.fixedRate ?? 0.02) : fixedMonthly / units;
        const total = direct + waste + fixed;
        const prices = pricesFromMargin(total, config);
        return { direct, waste, fixed, estimatedFixed, total, ...prices };
    }

    function resolveProductFixedCost(input = {}, config = {}) {
        const direct = Number(input.directCost || 0);
        const fixedMinutesRaw = input.fixedCostMinutes;
        const manualCostRaw = input.manualFixedCost;
        const hasManualCost = manualCostRaw !== undefined && manualCostRaw !== null && String(manualCostRaw).trim() !== '';
        const fixedMinutes = fixedMinutesRaw === undefined || fixedMinutesRaw === null || String(fixedMinutesRaw).trim() === '' ? 0 : Number(fixedMinutesRaw);
        const manualCost = hasManualCost ? Number(manualCostRaw) : null;
        const reason = String(input.reason || '').trim();
        const units = Number(config.unitsPerMonth || 0);
        const estimatedFixed = units <= 0;
        const automaticCost = estimatedFixed ? direct * Number(config.fixedRate ?? 0.02) : Number(config.fixedMonthly ?? 800000) / units;
        const availableMinutes = Number(config.fixedMinutesAvailable || 0);
        const fixedCostPerMinute = availableMinutes > 0
            ? Number(config.fixedMonthly ?? 800000) / availableMinutes
            : Number(config.laborPerMinute || 0);
        const errors = [];

        if (!Number.isFinite(fixedMinutes) || fixedMinutes < 0) errors.push('Los minutos para costo fijo no pueden ser negativos.');
        if (hasManualCost && (!Number.isFinite(manualCost) || manualCost < 0)) errors.push('El costo fijo manual no puede ser negativo.');

        const usesMinutes = fixedMinutes > 0;
        const usesAdjustment = hasManualCost || usesMinutes;
        if (usesAdjustment && !reason) errors.push('Ingrese el motivo del ajuste del costo fijo.');

        const mode = hasManualCost ? 'manual' : usesMinutes ? 'fixed_minutes' : 'automatic';
        const fixedCost = hasManualCost ? manualCost : usesMinutes ? fixedMinutes * fixedCostPerMinute : automaticCost;
        return {
            valid: errors.length === 0,
            errors,
            mode,
            usesAdjustment,
            estimatedFixed,
            automaticCost,
            fixedCost,
            fixedCostPerMinute,
            fixedMinutes: usesMinutes ? fixedMinutes : null,
            manualCost: hasManualCost ? manualCost : null,
            reason: usesAdjustment ? reason : '',
            difference: fixedCost - automaticCost
        };
    }

    function pricesFromMargin(cost, config = {}) {
        const wholesale = Number(cost) / (1 - Number(config.wholesaleMargin ?? 0.25));
        const publicPrice = Number(cost) / (1 - Number(config.publicMargin ?? 0.30));
        return { wholesale, public: publicPrice, wholesalePrice: wholesale, publicPrice };
    }

    function findMaterialByExactCode(materials, code) {
        const normalized = String(code || '').trim().toUpperCase();
        return (materials || []).find(item => String(item && item.codigo || '').trim().toUpperCase() === normalized);
    }

    function suggestSpecialMaterialCode(code) {
        const value = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
        const distance = (left, right) => {
            const row = Array.from({ length: right.length + 1 }, (_, index) => index);
            for (let i = 1; i <= left.length; i++) {
                let diagonal = row[0]; row[0] = i;
                for (let j = 1; j <= right.length; j++) {
                    const above = row[j];
                    row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (left[i - 1] === right[j - 1] ? 0 : 1));
                    diagonal = above;
                }
            }
            return row[right.length];
        };
        const ranked = ['ALGODON', 'CIERRE', 'DESLIZADOR'].map(candidate => ({ candidate, distance: distance(value, candidate) })).sort((a, b) => a.distance - b.distance);
        return ranked[0] && ranked[0].distance <= 2 ? ranked[0].candidate : '';
    }

    function materialFormDefinition(material = {}, requestedMode = '') {
        const unit = String(material.unidad || 'unidad').trim().toLowerCase();
        const isLengthUnit = unit === 'cm' || unit === 'm';
        const hasLength = Number(material.largo) > 0;
        const hasWidth = Number(material.ancho) > 0;
        const mode = isLengthUnit
            ? (requestedMode === 'length' || requestedMode === 'area' ? requestedMode : hasWidth && hasLength ? 'area' : !hasWidth && hasLength ? 'length' : 'area')
            : '';
        const unitLabels = { cm: 'cm', m: 'm', g: 'g', kg: 'kg', unidad: 'unidad' };
        const suffix = unitLabels[unit] || unit;
        if (!isLengthUnit) {
            if (unit === 'g' || unit === 'kg') {
                return { unit, mode: '', fields: ['contenido'], priceLabel: 'Costo del paquete completo ($)', contentLabel: `Contenido (${suffix})`, rateLabel: unit === 'kg' ? 'Costo por gramo' : 'Costo por gramo', rateUnit: 'g' };
            }
            return { unit, mode: '', fields: ['precio'], priceLabel: 'Costo por unidad ($)', contentLabel: '', rateLabel: 'Costo por unidad', rateUnit: 'unidad' };
        }
        if (mode === 'length') {
            return { unit, mode, fields: ['largo'], priceLabel: 'Costo del largo indicado ($)', lengthLabel: `Largo (${suffix})`, contentLabel: '', rateLabel: 'Costo por cm', rateUnit: 'cm' };
        }
        return { unit, mode: 'area', fields: ['ancho', 'largo'], priceLabel: 'Costo de la pieza completa ($)', widthLabel: `Ancho (${suffix})`, lengthLabel: `Largo (${suffix})`, contentLabel: '', rateLabel: unit === 'm' ? 'Costo por m²' : 'Costo por cm²', rateUnit: unit === 'm' ? 'm²' : 'cm²' };
    }

    function validateMaterialForm(data = {}, options = {}) {
        const definition = materialFormDefinition(data, data.measurementMode || data.modoMedicion || '');
        const errors = [];
        const price = Number(data.precio);
        if (!Number.isFinite(price) || price <= 0) errors.push('El costo debe ser mayor que cero.');
        if (definition.unit === 'cm' || definition.unit === 'm') {
            const length = Number(data.largo), width = Number(data.ancho);
            if (definition.mode === 'area') {
                if ((!Number.isFinite(length) || length <= 0) && !options.allowIncomplete) errors.push('Ingrese un largo mayor que cero.');
                if ((!Number.isFinite(width) || width <= 0) && !options.allowIncomplete) errors.push('Ingrese un ancho mayor que cero.');
            } else if ((!Number.isFinite(length) || length <= 0) && !options.allowIncomplete) errors.push('Ingrese un largo mayor que cero.');
        } else if (definition.unit === 'g' || definition.unit === 'kg') {
            const content = Number(data.contenidoUnidad);
            if ((!Number.isFinite(content) || content <= 0) && !options.allowIncomplete) errors.push('El contenido del paquete debe ser mayor que cero.');
        }
        return { valid: errors.length === 0, errors, definition };
    }

    function materialUnitRate(material = {}, mode = '') {
        const unit = String(material.unidad || 'unidad').trim().toLowerCase();
        const price = Number(material.precio), definition = materialFormDefinition(material, mode);
        if (!Number.isFinite(price) || price <= 0) throw new Error('El precio debe ser mayor que cero.');
        if (unit === 'g' || unit === 'kg') {
            const content = Number(material.contenidoUnidad);
            const grams = content * (unit === 'kg' ? 1000 : 1);
            if (!Number.isFinite(grams) || grams <= 0) throw new Error('El contenido del paquete debe ser mayor que cero.');
            return { amount: price / grams, unit: 'g', label: 'Costo por gramo' };
        }
        if (unit === 'cm' || unit === 'm') {
            const lengthCm = Number(material.largo) * (unit === 'm' ? 100 : 1);
            if (!Number.isFinite(lengthCm) || lengthCm <= 0) throw new Error('El largo base debe ser mayor que cero.');
            if (definition.mode === 'length') return { amount: price / lengthCm, unit: 'cm', label: 'Costo por cm' };
            const widthCm = Number(material.ancho) * (unit === 'm' ? 100 : 1), areaCm2 = lengthCm * widthCm;
            if (!Number.isFinite(areaCm2) || areaCm2 <= 0) throw new Error('El ancho y largo base deben ser mayores que cero.');
            return unit === 'm'
                ? { amount: price / (areaCm2 / 10000), unit: 'm²', label: 'Costo por m²' }
                : { amount: price / areaCm2, unit: 'cm²', label: 'Costo por cm²' };
        }
        return { amount: price, unit: 'unidad', label: 'Costo por unidad' };
    }

    function newPackagePurchase(material = {}, packages) {
        const unit = String(material.unidad || '').trim().toLowerCase();
        if (unit !== 'g' && unit !== 'kg') throw new Error('La conversión a gramos aplica solo a materiales g/kg.');
        const count = Number(packages), content = Number(material.contenidoUnidad), price = Number(material.precio);
        if (!Number.isFinite(count) || count <= 0 || !Number.isFinite(content) || content <= 0 || !Number.isFinite(price) || price <= 0) {
            throw new Error('Paquetes, contenido por presentación y precio del paquete deben ser mayores que cero.');
        }
        return { cantidad: count * content * (unit === 'kg' ? 1000 : 1), paquetes: count, contenidoPorPresentacion: content, unidadPresentacion: unit, valor: count * price };
    }

    function auditPackagePurchases(materials = [], movements = []) {
        const catalog = new Map((materials || []).map(item => [String(item.codigo || '').trim().toUpperCase(), item]));
        return (movements || []).filter(movement => movement.type === 'compraMP').flatMap(movement => {
            if (Number.isFinite(Number(movement.cantidadPaquetes))) return [];
            const material = catalog.get(String(movement.codigo || '').trim().toUpperCase());
            if (!material || !['g', 'kg'].includes(String(material.unidad || '').trim().toLowerCase())) return [];
            const unit = String(material.unidad).trim().toLowerCase(), gramsPerPackage = Number(material.contenidoUnidad) * (unit === 'kg' ? 1000 : 1);
            if (!Number.isFinite(gramsPerPackage) || gramsPerPackage <= 0) return [];
            const packageCount = Number(movement.cantidad) / gramsPerPackage, expectedValue = packageCount * Number(material.precio), value = Number(movement.valor);
            if (!Number.isFinite(expectedValue) || !Number.isFinite(value) || Math.abs(expectedValue - value) < 0.01) return [];
            return [{ movement, material, expectedValue, actualValue: value, packageCount }];
        });
    }

    function restoreProductCost(product, record) {
        return Object.assign(product, { costo: Number(record.totalCost), costoMO: Number(record.laborCost) || 0, desperdicio: Number(record.wasteCost) || 0, costoFijo: Number(record.fixedCost) || 0, mayorista: Number(record.wholesalePrice), publico: Number(record.publicPrice) });
    }

    function areaMaterialUsage(item, areaCm2) {
        const dimensions = normalizeBaseDimensionsCm(item);
        const baseArea = dimensions.lengthCm * dimensions.widthCm;
        const area = Number(areaCm2);
        if (!Number.isFinite(baseArea) || baseArea <= 0 || !Number.isFinite(area) || area < 0) {
            throw new Error('Las dimensiones o el área de la materia prima no son válidas.');
        }
        return area / baseArea;
    }

    function areaMaterialCost(item, widthCm, lengthCm, quantity) {
        const width = Number(widthCm), length = Number(lengthCm), count = Number(quantity);
        const price = Number(item && item.precio);
        if (!Number.isFinite(width) || width <= 0 ||
            !Number.isFinite(length) || length <= 0 ||
            !Number.isFinite(count) || count <= 0 ||
            !Number.isFinite(price) || price <= 0) {
            throw new Error('Revise el ancho, largo, cantidad y precio de la materia prima.');
        }
        const usage = areaMaterialUsage(item, width * length * count);
        return usage * price;
    }

    function calculateCostingMaterialLines(rows, materialCatalog) {
        const sourceRows = Array.isArray(rows) ? rows : [];
        const materials = Array.isArray(materialCatalog) ? materialCatalog : [];
        return Array.from({ length: 8 }, (_, index) => {
            const slot = index + 1, row = sourceRows[index] || {};
            const code = String(row.codigo || '').trim().toUpperCase();
            const width = Number(row.ancho) || 0, length = Number(row.largo) || 0;
            const quantityInput = Number(row.cantidad) || 0, quantity = quantityInput || 1;
            const hasOtherInput = width !== 0 || length !== 0 || quantityInput !== 0;
            const error = message => ({ slot, status: 'error', codigo: code, cost: 0, message });
            if (!code) return hasOtherInput
                ? error(`Materia prima ${slot}: seleccione el material o deje sus medidas y cantidad en cero.`)
                : { slot, status: 'unused', codigo: '', cost: 0, message: '' };

            const item = materials.find(material => material && !material.archived && String(material.codigo || '').trim().toUpperCase() === code);
            if (!item) return error(`Materia prima ${slot}: el código ${code} no existe o está archivado.`);
            if (width <= 0 || length <= 0 || quantity <= 0) return error(`Materia prima ${slot}: ancho, largo y cantidad deben ser mayores que cero.`);
            if (item.unitDimensionsAmbiguous) return error(`Materia prima ${slot} (${code}): concilie sus unidades y dimensiones en INVENTARIO_MP antes de costear.`);
            const dimensions = normalizeBaseDimensionsCm(item), baseArea = dimensions.widthCm * dimensions.lengthCm;
            if (!Number.isFinite(baseArea) || baseArea <= 0) return error(`Materia prima ${slot} (${code}): registre ancho y largo base mayores que cero en INVENTARIO_MP.`);
            if (!Number.isFinite(Number(item.precio)) || Number(item.precio) <= 0) return error(`Materia prima ${slot} (${code}): registre un costo unitario mayor que cero.`);
            try {
                const cost = areaMaterialCost(item, width, length, quantity);
                if (!Number.isFinite(cost)) return error(`Materia prima ${slot} (${code}): no se pudo calcular un costo válido.`);
                return { slot, status: 'used', codigo: item.codigo, detalle: item.detalle || '', width, length, quantity, cost, message: '' };
            } catch (cause) {
                return error(`Materia prima ${slot} (${code}): ${cause.message}`);
            }
        });
    }

    function countsByPeriod(records, getPeriod) {
        const periods = new Map();
        for (const record of records) {
            const period = getPeriod(record || {});
            if (!/^\d{4}-\d{2}$/.test(period)) continue;
            const entries = periods.get(period) || new Map();
            const key = serialized(record);
            entries.set(key, (entries.get(key) || 0) + 1);
            periods.set(period, entries);
        }
        return periods;
    }

    function assertImmutableRecords(previousRecords, nextRecords, periods, message) {
        const previous = countsByPeriod(previousRecords, record => record.period || String(record.fecha || '').slice(0, 7));
        const next = countsByPeriod(nextRecords, record => record.period || String(record.fecha || '').slice(0, 7));

        for (const period of periods) {
            const previousEntries = previous.get(period) || new Map();
            const nextEntries = next.get(period) || new Map();
            for (const [key, count] of previousEntries) {
                if ((nextEntries.get(key) || 0) !== count) throw new Error(message(period));
            }
            for (const [key, count] of nextEntries) {
                if ((previousEntries.get(key) || 0) !== count) throw new Error(message(period));
            }
        }
    }

    function assertClosedBalances(previousBalances, nextBalances) {
        const previous = countsByPeriod(previousBalances, balance => balance.period);
        const next = countsByPeriod(nextBalances, balance => balance.period);
        const periods = new Set([...previous.keys(), ...next.keys()]);

        for (const period of periods) {
            const previousEntries = previous.get(period) || new Map();
            const nextEntries = next.get(period) || new Map();
            const previousCount = [...previousEntries.values()].reduce((sum, count) => sum + count, 0);
            const nextCount = [...nextEntries.values()].reduce((sum, count) => sum + count, 0);
            if (nextCount > 1 || (previousCount && nextCount !== 1)) {
                throw new Error(`El balance cerrado de ${period} no se puede modificar ni eliminar.`);
            }
            if (!previousCount) continue;

            const oldBalance = JSON.parse([...previousEntries.keys()][0]);
            const newBalance = JSON.parse([...nextEntries.keys()][0]);
            const oldFinancialValues = { ...oldBalance };
            const newFinancialValues = { ...newBalance };
            delete oldFinancialValues.reportSnapshot;
            delete newFinancialValues.reportSnapshot;
            if (serialized(oldFinancialValues) !== serialized(newFinancialValues) ||
                (Object.hasOwn(oldBalance, 'reportSnapshot') &&
                    serialized(oldBalance.reportSnapshot) !== serialized(newBalance.reportSnapshot))) {
                throw new Error(`El balance cerrado de ${period} no se puede modificar ni eliminar.`);
            }
        }
    }

    function assertClosedPeriodIntegrity(previousMovements, nextMovements, previousBalances, nextBalances) {
        const oldBalances = Array.isArray(previousBalances) ? previousBalances : [];
        const newBalances = Array.isArray(nextBalances) ? nextBalances : [];
        const oldMovements = Array.isArray(previousMovements) ? previousMovements : [];
        const newMovements = Array.isArray(nextMovements) ? nextMovements : [];
        const periods = new Set(
            [...oldBalances, ...newBalances]
                .map(balance => String(balance && balance.period || ''))
                .filter(period => /^\d{4}-\d{2}$/.test(period))
        );
        const closedBalanceCounts = new Map();
        for (const balance of newBalances) {
            const period = String(balance && balance.period || '');
            if (!/^\d{4}-\d{2}$/.test(period)) continue;
            closedBalanceCounts.set(period, (closedBalanceCounts.get(period) || 0) + 1);
            if (closedBalanceCounts.get(period) > 1) {
                throw new Error(`Solo puede existir un balance cerrado para ${period}.`);
            }
        }

        assertClosedBalances(oldBalances, newBalances);
        assertImmutableRecords(
            oldMovements,
            newMovements,
            periods,
            period => `Los movimientos de ${period} están protegidos por un cierre y no se pueden modificar, eliminar ni agregar.`
        );

        return true;
    }

    function assertMovementPeriod(date, openPeriod, closedPeriods) {
        const period = String(date || '').slice(0, 7);
        const closed = new Set(closedPeriods || []);
        if (closed.has(period)) {
            throw new Error(`El periodo ${period} ya está cerrado; sus movimientos no se pueden modificar.`);
        }
        if (period !== openPeriod) {
            throw new Error(`Solo se permiten movimientos en el periodo abierto ${openPeriod}.`);
        }
        return true;
    }

    function movementIsLiveThrough(movement, date) {
        return Boolean(movement && !movement.void && typeof movement.fecha === 'string' && movement.fecha <= date);
    }

    function productStockAt(movements, code, date) {
        const rows = (Array.isArray(movements) ? movements : [])
            .filter(movement => movementIsLiveThrough(movement, date) && movement.codigo === code);
        const incoming = new Set(['entradaPT', 'compraPT', 'saldoInicialPT', 'ajustePT', 'devolucion_venta_reintegro']);
        const outgoing = new Set(['venta', 'credito', 'consignacion_pago']);
        return rows.reduce((stock, movement) => {
            const quantity = Number(movement.cantidad) || 0;
            if (incoming.has(movement.type)) return stock + quantity;
            if (outgoing.has(movement.type)) return stock - quantity;
            return stock;
        }, 0);
    }

    function materialStockAt(movements, code, date) {
        const rows = (Array.isArray(movements) ? movements : [])
            .filter(movement => movementIsLiveThrough(movement, date) && movement.codigo === code);
        const incoming = new Set(['compraMP', 'saldoInicialMP', 'ajusteMP']);
        return rows.reduce((stock, movement) => {
            const quantity = Number(movement.cantidad) || 0;
            if (incoming.has(movement.type)) return stock + quantity;
            if (movement.type === 'consumoMP') return stock - quantity;
            return stock;
        }, 0);
    }

    function productionMaterialRequirements(costRecord, productionQuantity, materialCatalog, retalConsumption) {
        const produced = Number(productionQuantity);
        if (!Number.isFinite(produced) || produced <= 0) {
            throw new Error('La cantidad producida debe ser mayor que cero.');
        }
        if (!costRecord || typeof costRecord !== 'object') {
            throw new Error('Costee el producto antes de registrar su producción.');
        }

        const normalizeCode = code => String(code || '').trim().toUpperCase();
        const materials = Array.isArray(materialCatalog) ? materialCatalog : [];
        const requirements = new Map();
        const findMaterial = code => {
            const normalized = normalizeCode(code);
            const item = materials.find(material =>
                material && !material.archived && normalizeCode(material.codigo) === normalized
            );
            if (!item) throw new Error(`La materia prima ${normalized || '(sin código)'} del costeo no existe o está archivada.`);
            return item;
        };
        const addRequirement = (code, quantity) => {
            const item = findMaterial(code);
            const amount = Number(quantity);
            if (!Number.isFinite(amount) || amount < 0) {
                throw new Error(`El consumo calculado para ${item.codigo} no es válido.`);
            }
            if (amount === 0) return;
            const previous = requirements.get(item.codigo);
            requirements.set(item.codigo, {
                codigo: item.codigo,
                detalle: item.detalle || '',
                cantidad: (previous ? previous.cantidad : 0) + amount
            });
        };

        const retalCode = normalizeCode(retalConsumption && retalConsumption.materialCode);
        let retalAreaRemaining = 0;
        if (retalConsumption) {
            const retalArea = Number(retalConsumption.usedAreaCm2);
            if (!retalCode || !Number.isFinite(retalArea) || retalArea <= 0) {
                throw new Error('El consumo de retal vinculado al producto no es válido.');
            }
            retalAreaRemaining = retalArea * produced;
        }

        let retalMatched = false;
        for (const row of Array.isArray(costRecord.materials) ? costRecord.materials : []) {
            const code = normalizeCode(row && row.codigo);
            const width = Number(row && row.width);
            const length = Number(row && row.length);
            const quantity = Number(row && row.quantity);
            if (!code || !Number.isFinite(width) || width <= 0 ||
                !Number.isFinite(length) || length <= 0 ||
                !Number.isFinite(quantity) || quantity <= 0) {
                throw new Error('El último costeo contiene una materia prima o medidas incompletas.');
            }

            const item = findMaterial(code);
            if (item.unitDimensionsAmbiguous) {
                throw new Error(`Concilie las unidades y dimensiones de ${item.codigo} antes de registrar producción.`);
            }
            const dimensions = normalizeBaseDimensionsCm(item);
            const baseArea = dimensions.widthCm * dimensions.lengthCm;
            if (!Number.isFinite(baseArea) || baseArea <= 0) {
                throw new Error(`Registre dimensiones base válidas para ${item.codigo} antes de registrar producción.`);
            }

            let usedArea = width * length * quantity * produced;
            if (!Number.isFinite(usedArea)) {
                throw new Error(`El consumo calculado para ${item.codigo} no es válido.`);
            }
            if (retalCode === code) {
                retalMatched = true;
                const usedFromRetal = Math.min(usedArea, retalAreaRemaining);
                usedArea -= usedFromRetal;
                retalAreaRemaining -= usedFromRetal;
            }
            addRequirement(item.codigo, usedArea / baseArea);
        }

        if (retalConsumption && (!retalMatched || retalAreaRemaining > 1e-6)) {
            throw new Error('El área del retal no coincide con la materia prima y el consumo del último costeo.');
        }

        for (const [codeKey, quantityKey] of [
            ['closureCode', 'closureQuantity'],
            ['cottonCode', 'cottonQuantity'],
            ['sliderCode', 'sliderQuantity']
        ]) {
            const rawQuantity = costRecord[quantityKey];
            const quantity = rawQuantity === undefined || rawQuantity === null || rawQuantity === ''
                ? 0
                : Number(rawQuantity);
            if (!Number.isFinite(quantity) || quantity < 0) {
                throw new Error(`La cantidad de ${quantityKey} en el último costeo no es válida.`);
            }
            if (quantity > 0) addRequirement(costRecord[codeKey], quantity * produced);
        }

        addRequirement('ETIQUETA', produced);

        return [...requirements.values()].map(item => ({
            ...item,
            cantidad: Math.round(item.cantidad * 1e6) / 1e6
        })).filter(item => item.cantidad > 0);
    }

    function consignedStockAt(movements, code, date) {
        const rows = (Array.isArray(movements) ? movements : [])
            .filter(movement => movementIsLiveThrough(movement, date) && movement.codigo === code);
        return rows.reduce((quantity, movement) => {
            const amount = Number(movement.cantidad) || 0;
            if (movement.type === 'consignacion_entrega') return quantity + amount;
            if (movement.type === 'consignacion_pago' || movement.type === 'consignacion_devolucion') return quantity - amount;
            return quantity;
        }, 0);
    }

    function creditBalanceAt(movements, client, date) {
        return (Array.isArray(movements) ? movements : [])
            .filter(movement => movementIsLiveThrough(movement, date) && movement.cliente === client)
            .reduce((balance, movement) => {
                const amount = Number(
                    movement.type === 'devolucion_credito' && movement.deudaAplicada !== undefined
                        ? movement.deudaAplicada
                        : movement.valor
                ) || 0;
                if (movement.type === 'credito') return balance + amount;
                if (['abono', 'devolucion', 'devolucion_credito'].includes(movement.type)) return balance - amount;
                return balance;
            }, 0);
    }

    function receivableAt(movements, date, client) {
        const rows = (Array.isArray(movements) ? movements : [])
            .filter(movement => movementIsLiveThrough(movement, date));
        const credits = rows
            .filter(movement =>
                (client === undefined || movement.cliente === client) &&
                ['credito', 'abono', 'devolucion', 'devolucion_credito'].includes(movement.type)
            )
            .reduce((balance, movement) => {
                const amount = Number(
                    movement.type === 'devolucion_credito' && movement.deudaAplicada !== undefined
                        ? movement.deudaAplicada
                        : movement.valor
                ) || 0;
                return balance + (movement.type === 'credito' ? amount : -amount);
            }, 0);
        const settledDeliveries = new Set(
            rows.filter(movement =>
                ['consignacion_pago', 'consignacion_devolucion'].includes(movement.type) && movement.ref
            ).map(movement => movement.ref)
        );
        const consignments = rows
            .filter(movement =>
                movement.type === 'consignacion_entrega' &&
                (client === undefined || movement.cliente === client) &&
                movement.id &&
                !settledDeliveries.has(movement.id)
            )
            .reduce((balance, movement) => balance + (Number(movement.valor) || 0), 0);
        return credits + consignments;
    }

    function endOfPeriod(month) {
        const date = new Date(`${month}-01T12:00:00`);
        date.setMonth(date.getMonth() + 1);
        date.setDate(0);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    function previousMonth(month) {
        const date = new Date(`${month}-01T12:00:00`);
        date.setMonth(date.getMonth() - 1);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    }

    function calculateMonthlyBalance(movements, month, balanceHistory, balanceInputs, settings, nofab) {
        const ledger = Array.isArray(movements) ? movements : [];
        const history = Array.isArray(balanceHistory) ? balanceHistory : [];
        const inputs = balanceInputs && typeof balanceInputs === 'object' ? balanceInputs : {};
        const resaleCatalog = Array.isArray(nofab) ? nofab : [];
        const periodEnd = endOfPeriod(month);
        const rows = ledger.filter(movement =>
            movementIsLiveThrough(movement, periodEnd) &&
            !movement.conteoFisico &&
            movement.fecha >= `${month}-01`
        );
        const prior = history.find(balance => balance.period === previousMonth(month));
        const input = inputs[month] || {};
        const fondo = Number(input.fondoInicial ?? prior?.fondoSiguiente ?? settings?.fondoInicial) || 0;
        const retiroPct = 20;
        const total = items => items.reduce((sum, movement) => sum + (Number(movement.valor) || 0), 0);
        const paymentType = movement => String(movement.medio || '').trim().toLocaleLowerCase('es-CO');
        const validMethods = ['efectivo', 'transferencia'];
        const cashRows = rows.filter(movement =>
            (['venta', 'abono'].includes(movement.type) &&
                (validMethods.includes(paymentType(movement)) || (movement.type === 'abono' && paymentType(movement) === 'otro'))) ||
            ['consignacion_pago', 'otherIngreso'].includes(movement.type)
        );
        const efectivo = total(cashRows.filter(movement => paymentType(movement) === 'efectivo'));
        const transferencias = total(cashRows.filter(movement => paymentType(movement) === 'transferencia'));
        const otros = total(cashRows.filter(movement => !validMethods.includes(paymentType(movement))));
        const recaudo = efectivo + transferencias + otros;
        const disponible = fondo + recaudo;
        const creditos = total(rows.filter(movement => movement.type === 'credito'));
        const abonos = total(rows.filter(movement => movement.type === 'abono'));
        const devoluciones = rows
            .filter(movement => ['devolucion', 'devolucion_credito'].includes(movement.type))
            .reduce((sum, movement) => {
                const amount = movement.type === 'devolucion_credito' && movement.deudaAplicada !== undefined
                    ? movement.deudaAplicada
                    : movement.valor;
                return sum + (Number(amount) || 0);
            }, 0);
        const cartera = receivableAt(ledger, periodEnd);
        const comprasMP = total(rows.filter(movement => movement.type === 'compraMP'));
        const resaleRows = rows.filter(movement =>
            movement.type === 'compraPT' || (movement.type === 'entradaPT' && movement.tipo === 'reventa')
        );
        const comprasReventa = resaleRows.reduce((sum, movement) =>
            sum + (movement.type === 'entradaPT'
                ? (Number(movement.precio ?? ((Number(movement.cantidad) || 0) ? (Number(movement.valor) || 0) / (Number(movement.cantidad) || 0) : 0)) || 0) * (Number(movement.cantidad) || 0)
                : Number(movement.valor) || 0), 0);
        const costosFijosNoFabricados = resaleRows.reduce((sum, movement) =>
            sum + (Number(movement.cantidad) || 0) *
                (Number(resaleCatalog.find(item => item.codigo === movement.codigo)?.costoFijo) || 0), 0);
        const gastos = total(rows.filter(movement => movement.type === 'gasto'));
        const laborIndirecta = total(rows.filter(movement => movement.type === 'manoObraIndirecta'));
        const fabricacion = comprasMP;
        const pagos = total(rows.filter(movement => movement.type === 'cashOut'));
        const cajaFinal = disponible - pagos;
        const retiro = recaudo * retiroPct / 100;
        const fondoSiguiente = cajaFinal - retiro;
        const entriesBad = rows.filter(movement =>
            movement.type === 'entradaPT' &&
            (!movement.codigo || !movement.detalle || (Number(movement.cantidad) || 0) <= 0 || (Number(movement.precio) || 0) < 0)
        );
        const salesBad = rows.filter(movement =>
            movement.type === 'venta' &&
            (!movement.codigo || !movement.detalle || (Number(movement.cantidad) || 0) <= 0 ||
                (Number(movement.precio) || 0) < 0 || (Number(movement.descuento) || 0) < 0 ||
                !validMethods.includes(paymentType(movement)))
        );
        const creditsBad = rows.filter(movement =>
            (movement.type === 'credito' &&
                (!movement.codigo || !movement.detalle || (Number(movement.cantidad) || 0) <= 0 || (Number(movement.valor) || 0) <= 0)) ||
            (movement.type === 'abono' && ((Number(movement.valor) || 0) <= 0 || !movement.medio))
        );
        const expensesBad = rows.filter(movement =>
            (['compraMP', 'compraPT', 'gasto'].includes(movement.type) && (Number(movement.valor) || 0) <= 0) ||
            (movement.type === 'compraMP' && (!movement.codigo || (Number(movement.cantidad) || 0) <= 0)) ||
            (movement.type === 'gasto' && !movement.categoria)
        );
        const incompleteCount = entriesBad.length + salesBad.length + creditsBad.length + expensesBad.length;
        const estado = incompleteCount ? 'BLOQUEADO - REVISAR CAPTURA' : 'OK - PUEDE CONTINUAR';
        const paymentRows = rows.filter(movement =>
            movement.type === 'cashOut' && (Number(movement.valor) || 0) > 0
        );
        return {
            period: month, fondo, retiroPct, efectivo, transferencias, otros, recaudo, disponible,
            creditos, abonos, devoluciones, cartera, fabricacion, comprasMP, comprasReventa,
            costosFijosNoFabricados, gastos, laborIndirecta, pagos, cajaFinal, retiro, fondoSiguiente,
            rows, cashRows, paymentRows, entriesBad, salesBad, creditsBad, expensesBad, incompleteCount, estado
        };
    }

    function prepareVoid(movements, movementId, options) {
        const source = Array.isArray(movements) ? movements : [];
        const movement = source.find(item => item && item.id === movementId);
        if (!movement || movement.void) return source;

        assertMovementPeriod(movement.fecha, options.openPeriod, options.closedPeriods);
        assertMovementPeriod(options.voidDate, options.openPeriod, options.closedPeriods);
        const reason = String(options.reason || '').trim();
        if (!reason) throw new Error('Indique el motivo para conservarlo en el historial.');

        const group = movement.operationId
            ? source.filter(item => item.operationId === movement.operationId && !item.void)
            : [movement];
        const groupIds = new Set(group.map(item => item.id));
        if (group.some(item => String(item.fecha || '').slice(0, 7) !== options.openPeriod)) {
            throw new Error('La operación incluye movimientos de otro periodo y no se puede anular como un solo grupo.');
        }
        if (source.some(item => !item.void && item.ref && groupIds.has(item.ref) && !groupIds.has(item.id))) {
            throw new Error('Anule primero las operaciones dependientes de esta transacción.');
        }
        if (movement.type === 'credito' && source.some(item =>
            !item.void &&
            item.type === 'abono' &&
            String(item.cliente || '').trim().toLocaleLowerCase('es-CO') === String(movement.cliente || '').trim().toLocaleLowerCase('es-CO') &&
            item.fecha >= movement.fecha
        )) {
            throw new Error('No se puede anular el crédito mientras existan abonos del cliente que no estén vinculados a un crédito específico.');
        }

        const reversalId = options.createId();
        const reversed = source.map(item => groupIds.has(item.id)
            ? { ...item, void: true, voidedAt: options.voidDate, voidReason: reason, reversedBy: reversalId }
            : item
        );
        reversed.push({
            id: reversalId,
            type: 'anulacion',
            detalle: `Anulación de ${movement.type}: ${reason}`,
            ref: movement.id,
            originalMovementId: movement.id,
            originalDate: movement.fecha,
            originalType: movement.type,
            reversedMovementIds: group.map(item => item.id),
            motivo: reason,
            fecha: options.voidDate,
            valor: 0,
            void: false
        });
        return reversed;
    }

    function consignmentStatus(delivery, movements) {
        const settlements = (Array.isArray(movements) ? movements : [])
            .filter(item => item && item.ref === delivery.id && ['consignacion_pago', 'consignacion_devolucion'].includes(item.type));
        const settlement = settlements.find(item => !item.void);
        if (settlement) return settlement.type === 'consignacion_pago' ? 'Pagada' : 'Devuelta';
        if (settlements.length) return 'Pendiente';
        return delivery.estado || 'Pendiente';
    }

    function consignmentActiveQuantity(delivery, movements) {
        if (!delivery || delivery.type !== 'consignacion_entrega' || delivery.void) return 0;
        const settlement = (Array.isArray(movements) ? movements : [])
            .find(item => item && !item.void && item.ref === delivery.id &&
                ['consignacion_pago', 'consignacion_devolucion'].includes(item.type));
        if (settlement) return 0;
        return Math.max(0, Number(delivery.cantidad) || 0);
    }

    return {
        assertClosedPeriodIntegrity,
        assertMovementPeriod,
        productStockAt,
        materialStockAt,
        productionMaterialRequirements,
        consignedStockAt,
        normalizeBaseDimensionsCm,
        calculateCost,
        resolveProductFixedCost,
        pricesFromMargin,
        findMaterialByExactCode,
        suggestSpecialMaterialCode,
        materialFormDefinition,
        validateMaterialForm,
        materialUnitRate,
        newPackagePurchase,
        auditPackagePurchases,
        restoreProductCost,
        areaMaterialUsage,
        areaMaterialCost,
        calculateCostingMaterialLines,
        creditBalanceAt,
        receivableAt,
        calculateMonthlyBalance,
        prepareVoid,
        consignmentStatus,
        consignmentActiveQuantity
    };
});
