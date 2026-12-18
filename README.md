# COLIPETS

COLIPETS is a static progressive web app. It opens directly without requiring an account; data is saved on the current device. Signing in to Supabase is optional and enables syncing app data between devices. The Supabase client uses only the public anon key; row-level security keeps each account's data separate.

Live app: https://emprendemas15-ship-it.github.io/colipets/

The public GitHub repository contains application source, not business spreadsheets or generated reconciliation files. The deployment workflow copies only the files needed to run the PWA.

## Create and configure Supabase

1. Create a Supabase project in South America (São Paulo) and keep its database password private.
2. In the Supabase SQL Editor, run [`supabase/migrations/20261109000000_colipets_shared_state.sql`](./supabase/migrations/20261109000000_colipets_shared_state.sql). It creates the per-account state table, row-level security policies, an atomic merge function, and realtime updates.
3. Run [`supabase/migrations/20261209200800_protect_colipets_closed_periods.sql`](./supabase/migrations/20261209200800_protect_colipets_closed_periods.sql). It prevents updates from changing or removing closed monthly balances and their movements.
4. In **Project Settings → API**, copy the Project URL and the public `anon`/publishable key. Never use or publish the `service_role` or secret key in this browser app.
5. In **Authentication → URL Configuration**, set the Site URL and redirect allow list to `https://emprendemas15-ship-it.github.io/colipets/`.
6. In **Authentication → Providers → Email**, enable email/password sign-in and turn off **Confirm email**. This lets the owner create the account without access to an email inbox; use a syntactically valid email such as `colipets@gmail.com` and keep the password private.
7. Run [`supabase/migrations/20261109000001_lock_colipets_sync_to_single_account.sql`](./supabase/migrations/20261109000001_lock_colipets_sync_to_single_account.sql). It locks cloud sync until an owner is explicitly authorized.
8. Create the account from COLIPETS. Since **Confirm email** is off, it should sign in immediately without an email link. Then in the SQL Editor, authorize it by running the query below, replacing `EMAIL_DE_LA_CUENTA` with its email. Finally, disable **Allow new users to sign up** in the Supabase Auth settings. Do not share or put the account password in GitHub.
9. Run [`supabase/migrations/20261211161000_prevent_colipets_sync_resurrection.sql`](./supabase/migrations/20261211161000_prevent_colipets_sync_resurrection.sql). It applies persistent deletion tombstones in PostgreSQL so stale offline clients cannot re-add removed records.

   ```sql
   insert into public.colipets_sync_owner (singleton, user_id)
   select true, id
   from auth.users
   where lower(email) = lower('EMAIL_DE_LA_CUENTA')
   on conflict (singleton) do update set user_id = excluded.user_id;
   ```

   The query should insert exactly one row. If it inserts zero, make sure the account was created before running the query and that the email matches.

## Publish on GitHub Pages

1. Create a **public** GitHub repository named `colipets` and push this project to its `main` branch.
2. Open **Settings → Secrets and variables → Actions** and add these repository secrets:
   - `SUPABASE_URL`: the Supabase Project URL.
   - `SUPABASE_ANON_KEY`: the public anon/publishable key.
3. Under **Settings → Pages**, select **GitHub Actions** as the build and deployment source.
4. The workflow deploys on each push to `main`. After the first successful run, open the Pages URL shown in the deployment. The app opens directly; sign in only if you want to sync between devices.

The workflow writes the public client configuration only into the generated Pages artifact. It fails instead of publishing an app without its Supabase connection settings.

## Data and offline use

COLIPETS opens directly in local mode, and its data stays on that device unless you choose **Sincronizar entre dispositivos** and sign in. With an authorized session, changes sync automatically after edits and are retried every minute while the app is open; realtime updates bring in changes from other devices. Only the account explicitly authorized in `colipets_sync_owner` can use cloud sync; all other accounts are denied by row-level security. On the first sign-in, existing `taller_*` and `colipets_*` app data in that browser is merged into the account. Catalog entries merge by code and movements by ID; cloud values win if the same record differs. Persistent tombstones are applied during client merges and again in the PostgreSQL sync function, so deleted records in an offline snapshot cannot be uploaded again. Apply the tombstone migration before reconnecting older clients. Use the same account on each device.

During sign-in, COLIPETS checks the authorized account and reads its saved state concurrently, then writes the initial merged state before reporting that synchronization is ready.

Use **Conteo físico** from either inventory section to reconcile products and raw materials. Enter only the items counted; blank fields are left unchanged. These stock-only adjustments are excluded from the monthly balance.

## Importar el Excel de forma privada

En **Copia de seguridad**, seleccione el paquete privado `COLIPETS-excel-import.json` para combinar los catálogos, clientes y movimientos históricos con los datos del navegador. La aplicación pública no incluye esos catálogos ni los datos de clientes. La importación es idempotente, crea una copia previa de recuperación y concilia existencias con ajustes físicos sin alterar balances cerrados ni sus movimientos; si el paquete requiere cambiar un periodo cerrado, se rechaza. Los valores faltantes, códigos duplicados y dimensiones por verificar quedan señalados en **Conciliación de datos originales**; no se convierten silenciosamente en costos confiables.

El paquete y el libro de Excel contienen datos comerciales y de clientes: no se incluyen en el repositorio ni en el despliegue público. La app pedirá confirmación antes de importarlos. Si ya hay una sesión de sincronización activa, confirmar también enviará los datos a la cuenta Supabase autorizada; cancele la importación si no desea hacerlo.

## Validations and linked inventory

- Sales, credits, and consignment deliveries require available finished-product stock for the movement date. Credits reduce stock; consigned units are reserved and leave inventory when paid, or become available again when returned.
- Manufacturing requires an active product with a saved cost record and enough raw materials for the selected date. The latest **COSTOS** record is the recipe: production scales its material dimensions and components by the batch quantity, records each raw-material consumption with the finished-product entry, and reverses both together when that open-period operation is voided. Purchases for resale add resale inventory; purchases of raw materials add material inventory.
- In **COSTOS**, choose **Solo guardar costeo** to preserve inventory, **Producto ya elaborado** to add finished units without consuming raw materials, or **Fabricar ahora** to add finished units and consume the recipe materials for the selected date.
- Los costos por área dividen el área usada en cm² por el área base registrada en el inventario (metros se convierten a cm) y multiplican por el precio y la cantidad. Las medidas base se respetan; valide dimensiones antiguas del catálogo. El desperdicio y el porcentaje de respaldo del costo fijo son configurables por separado. El costo fijo normal es costos fijos mensuales ÷ unidades mensuales; si no hay unidades usa su propio porcentaje estimado. Los precios mayorista y público se calculan por margen sobre precio de venta. Los cálculos conservan precisión y redondean solo al presentar.
- Product and material selectors use the catalogs and fill related details and prices. Purchases require a catalog code for inventory items; an empty code is an operating expense.
- Movement dates are limited to the first open monthly period. Save that month's balance before registering movements in the following month. Payments, refunds, and consignment settlements cannot predate their original transaction.
- Closed monthly balances and their movements are immutable in the app and, after applying the closed-period migration, in Supabase. Backups and Excel imports that would change a closed period are rejected.
- Closing a month also records its inventory valuation and cash balances for the management report, so later catalog or opening-cash changes do not rewrite those historical figures.
- Required fields, positive quantities, valid totals, stock availability, and original transaction references are checked before a record is accepted.
- Monthly cash outflows use the recorded payments (`cashOut`), not the full amount of a partially paid purchase; indirect labor is included in period costs. Receivables and unsettled consignments are calculated through the selected period end.
- The customer list, dashboard, monthly balance, and management report share the same historical receivable calculation. Abono validation remains limited to credit balances and cannot consume an unsettled consignment.

## Regression tests

Run `node --test` to exercise synchronization, closed-period protections, inventory movement effects, customer receivables, and monthly cash/balance calculations.

## Quotes

Open **Cotizaciones** from the navigation menu. Add multiple active catalog products regardless of stock, or estimate a custom bed from a saved fabrication plan. Custom estimates use the selected dimensions and materials plus the catalog's material prices; missing or unreconciled costs are reported instead of silently treated as free. Suggested prices and quantities can be edited before saving. Quotes can be reopened and printed or saved as PDF, and they do not reserve stock, create inventory movements, or affect the monthly balance.

If Supabase is unavailable, COLIPETS still opens in local mode. Local-only changes are not uploaded until you sign in. Sync responses are applied only when local data has not changed while the request was in flight; otherwise COLIPETS retries with the newer local state instead of applying an older snapshot. The PWA caches its app shell for offline access after the first successful visit. Export a COLIPETS backup before changing devices or accounts.

The cost history is the source of truth for costs and prices saved by **COSTOS**. If a synchronized catalog snapshot contains older zero values, COLIPETS restores the latest saved cost record for that product (including archived products) without changing its inventory or history.

The Excel workbook, `outputs/`, local Node modules, and spreadsheet-analysis scripts are intentionally excluded from GitHub by [`.gitignore`](./.gitignore).

## Cost formulas

In **COSTOS**, area-based material cost is used area in cm2 divided by the recorded inventory base area (meter dimensions are converted to cm), multiplied by base price and quantity. Labor is minutes times the configurable rate. Closure, cotton, and slider use exact material codes; thread/nylon and label are entered in COP. Waste and fixed-cost fallback percentages are configured independently. Fixed cost per unit is monthly fixed costs divided by monthly production; if production is zero, the fixed-cost fallback rate applies. Wholesale and retail prices use margin over selling price. Calculations retain precision and round only for display.

Product cost records can optionally override fixed cost with fixed-cost minutes or a manual amount. Manual cost takes precedence, then fixed-cost minutes at `monthly fixed costs ÷ available fixed minutes`, then the existing automatic fixed-cost calculation; with monthly production at zero, its configured fallback percentage remains in effect. A reason is required for either override. The automatic reference, override, difference, and reason are stored on that cost record. The global default is 8,000 available minutes per month ($100/minute with $800,000 monthly fixed costs); saved products retain their own overrides, and history rows can reopen the saved recipe and adjustment. The isolated browser capture script is `node tools/capture-fixed-cost-adjustments.js`; it uses the local demo server at port 8093, an ephemeral browser context, and writes screenshots under ignored `outputs/capturas/`.


## Materias primas: unidades y compras

En INVENTARIO_MP, el costo de tela o espuma cubre la pieza completa definida por ancho y largo. El costo de cierre por largo cubre la longitud base. Para g/kg, el costo indicado es el del paquete y el contenido se conserva en la unidad elegida; el costo unitario se calcula al consultar el costo por gramo. Las compras nuevas de estos paquetes solicitan cantidad de paquetes, calculan su valor como paquetes por precio del paquete y agregan al stock el peso equivalente en gramos. Los movimientos históricos se conservan; la pantalla de materias primas muestra compras cuyo valor no coincide con paquetes estimados por el contenido y el precio actual del catálogo.
## Local cost end-to-end demo

The isolated browser walkthrough is reproducible without adding project dependencies. Start the dependency-free local server with `node tools/serve-demo.js 8093`, then run `npx.cmd --yes --package=playwright -c "node tools/seed-demo.js --visible"` in another terminal. The script uses a new persistent profile under ignored `outputs/perfil-demo/`, blocks remote requests whose URL contains `supabase`, verifies the local Supabase URL and key are blank, and submits the regular material, product, costing, and production forms with a visible Chromium window and 700 ms slow motion. It leaves the browser open on the calculated COSTOS form; close that window to end the script. If the costing screen rejects the inputs, it saves diagnostic screenshots and stops before fabrication. Set `COLIPETS_CHROME_PATH` if Chrome or Edge is installed in a nonstandard location. Override the demo URL with `COLIPETS_DEMO_URL` when using another port.

To repeat the current fixed-cost and tag-consumption check on port 8093, run `node tools/seed-demo.js --visible --followup-visible`. This uses a fresh ignored profile, sets waste to 0%, checks the $62,559 total at 40 units, fabricates one bed, verifies that ETIQUETA stock ends at 9, saves new screenshots with the `repeticion` suffix, and leaves the new visible browser open on COSTOS.

Seed and result JSON files plus screenshots are written under `outputs/`, which `.gitignore` excludes. The generated files are local test data and are not included in the PWA or deployment. Screenshots go to `outputs/capturas/`.
