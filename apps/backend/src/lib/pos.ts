import { storyline } from "./storyline"

/** The counter-sale channel: sales channel name, its publishable key title, and the metadata flag that marks it. */
export const POS_CHANNEL_NAME = "POS"
export const POS_KEY_TITLE = "POS"

/** Buyer used on a counter sale when the caller gives no email. */
export const walkInEmail = () => `walkin@${storyline.id}.local`
