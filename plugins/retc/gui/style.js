const ui = require("@opencode/ui")

const light = { bg: "#9a9a9a", fg: "#141414", border: "#666666" }
const dark = { bg: "#2b2b2b", fg: "#e6e6e6", border: "#555555" }
const defaults = { ...light, size: 13.5, line: 1.65, font: "sans", markdown: true }

/** @param {WindowContext} ctx */
module.exports = function createStyle(ctx) {
  const store = ctx.GetService("Store").Value("style", defaults)
  const read = () => ({ ...defaults, ...store.Get() })
  const fields = /** @type {const} */ ([
    ["bg", "背景色"], ["fg", "文字色"], ["border", "边框色"], ["size", "字号"], ["line", "行高"],
  ])
  const editors = fields.map(([key, label]) => {
    const editor = ctx.CreateEditor(String(read()[key]))
    const valid = () => {
      const text = editor.Text()
      if (key === "line") return Number(text) >= 1 && Number(text) <= 4
      if (key === "size") return Number(text) >= 8 && Number(text) <= 64
      return /^#[a-f\d]{6}$/i.test(text)
    }
    editor.Changed.Connect(text => {
      if (!valid() || String(read()[key]) === text) return
      store.Set({ ...read(), [key]: key === "line" || key === "size" ? Number(text) : text })
    })
    return { key, label, editor, valid }
  })
  store.Changed.Connect(value => {
    for (const { editor, key } of editors) {
      if (!editor.Focused() && editor.Text() !== String(value[key])) editor.SetText(String(value[key]))
    }
  })

  /** @param {string} text @param {boolean} done */
  function content(text, done) {
    const { size, line, font, markdown, bg, border, fg } = read()
    const body = { size, lineHeight: line * size, selectable: true }
    // Native Markdown supplies its own theme colors. Avoid a low contrast mix with custom fills.
    const rich = done && markdown
    return ui.col({ w: "full", pad: 10, radius: 6, borderWidth: 1, border: ui.hex(border),
      fill: rich ? "surface-1" : ui.hex(bg) }, [rich ? ui.markdown({ ...body, source: text })
        : ui.text(text, { ...body, wrap: true, color: ui.hex(fg), mono: font === "mono" })])
  }

  function controls() {
    const skin = read()
    return [
      ui.row({ gap: 6 }, [
        ui.button({ text: "浅灰", onPress: () => store.Set({ ...read(), ...light }) }),
        ui.button({ text: "深灰", onPress: () => store.Set({ ...read(), ...dark }) }),
      ]),
      ...editors.map(({ key, label, editor, valid }) => ui.row({ key, gap: 6, align: "center" }, [
        ui.text(label, { w: 56 }), ui.field({ editor, grow: 1, label, invalid: !valid() }),
      ])),
      ui.select({ label: "字体", value: skin.font, options: [
        { value: "sans", label: "默认字体" }, { value: "mono", label: "等宽字体" },
      ], onChange: event => store.Set({ ...read(), font: event.value || "sans" }) }),
      ui.button({ text: skin.markdown ? "完成后使用 Markdown" : "始终使用纯文本",
        onPress: () => store.Set({ ...read(), markdown: !skin.markdown }) }),
      ui.text("配色和字体适用于纯文本。颜色用 #RRGGBB，字号 8–64，行高 1–4。", { color: "text-weak" }),
      content("思考译文预览", false),
    ]
  }
  return { controls, content, version: () => [store.Version(), ...editors.map(item => item.editor.Version())].join(":") }
}
