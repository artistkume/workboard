import {start} from './host.mjs'

// Orca calls this once when the plugin starts.
let running
export default async function activate(orca){running=start(orca);await running}
export async function deactivate(){await (await running)?.stop()}
