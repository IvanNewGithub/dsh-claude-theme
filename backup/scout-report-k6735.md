# Scout Report — k6735 (полировка сайдбара Claude × Nothing)

Попутные находки вне правки этого тикета (file:line):

1. **`plugins/sidebar-feed/lib/client.js:884-891` (SC-правила)** — холст сайдбара
   принудительно тёплый кремовый `#F4F1EA !important` в обеих палитрах; dark-токены
   скина до сайдбара не доходят. Поэтому графитовая поверхность модуля в dark
   задана отдельным Zone B-блоком `body[data-ds-dark-theme]`, а не токенами скина.
   Ниже модуля (СЕССИИ/чипы/карточки) в dark остаётся кремовый холст —
   предсуществующее поведение, не тронуто этим тикетом.

2. **Upstream-CSS DSH sidebar (бандл): `.panelTrailing{margin-left:auto}`** — в
   icon-only ячейках дока auto-margin гасит `justify-content:center` и прижимает
   иконку Plugin Market к левому бордеру ячейки (точная причина асимметрии из
   дефекта №1). Починено в Zone B: `panelTrailing` скрыт внутри нав-модуля.

3. **Upstream-CSS DSH: `scrollArea::before` — 8px grid-spacer** первой строкой
   скролл-области (внутренняя часть «дыры» над нав-блоком). Скомпенсировано в
   Zone B нулями margin у `newSession` / `newSessionRow` / `scrollRegion`;
   итоговый зазор от кнопки до контейнера = 8px (в спеке 8–12).

4. **Ячейка «Ещё» — не `panelEntry`**, а `span.EayMpa_root.zxx42G_moreAnchor`
   (anchor-name меню). Селекторы дока намеренно дублируются для `moreAnchor`.

5. **`~/.dsh/skins/claude/skin.json`** расходится с репо: в репо есть блок
   `preview` (light/dark jpg), в живой копии его нет (старый seed). Косметика,
   на рендер не влияет; не синхронизирован намеренно (живой seed управляется
   skin-центром). `skin.css`/`patches.css` идентичны во всех трёх копиях
   (репо ↔ dsh-030 ↔ ~/.dsh/skins/claude), `client.js` идентичен репо ↔ dsh-030
   (живой путь загрузки через symlink профиля desktop).

6. **`plugins/sidebar-feed/lib/client.js:930` (старая строка Zone B)** — прежний
   dock-капсул-стиль давал ячейкам внешние бордеры и высоту 28px; заменён на
   внутренний hairline-раздел 34px по спеку.