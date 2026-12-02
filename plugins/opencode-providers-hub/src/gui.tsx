import { Plugin } from "@opencode/plugin/gui"
import { definition } from "./gui/definition"
import { setup } from "./gui/window"

// The "./gui-experimental" entry that the desktop app loads.
export default Plugin.define({ ...definition, setup })
