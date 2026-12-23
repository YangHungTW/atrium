// The parts of the page written again, by their tab: what shell.js draws in a part's place. A part is
// moved by adding its component here and its tab to MOVED (place.js); until then it says it is not yet.
import { Board } from "./board.js";
import { Talk } from "./talk.js";
import { Needs } from "./needs.js";
import { Front } from "./front.js";
import { Reports } from "./reports.js";

export const VIEWS = { board: Board, talk: Talk, needs: Needs, chat: Front, reports: Reports };
