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
        consignedStockAt,
        creditBalanceAt,
        receivableAt,
        calculateMonthlyBalance,
        prepareVoid,
        consignmentStatus,
        consignmentActiveQuantity
    };
});
