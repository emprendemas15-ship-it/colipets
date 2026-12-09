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

    return { assertClosedPeriodIntegrity, assertMovementPeriod, prepareVoid, consignmentStatus };
});
