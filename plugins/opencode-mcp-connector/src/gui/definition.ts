import { Schema } from "effect"
import { Plugin, Store } from "@opencode/plugin/gui"
import { en } from "./i18n/en.ts"
import { zh } from "./i18n/zh.ts"
import { DEFAULT_REGISTRY_URL } from "../constants.ts"

// Declarations the host reads before either setup runs: stored window state and copy.
export const definition = Plugin.define({
  stores: {
    prefs: Store.global(
      Schema.Struct({
        registryUrl: Schema.String,
        showTitlebar: Schema.Boolean,
      }),
      {
        registryUrl: DEFAULT_REGISTRY_URL,
        showTitlebar: false,
      },
    ),
  },
  i18n: { en, zh, "zh-CN": zh, "zh-Hans": zh },
})
