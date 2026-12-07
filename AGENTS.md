# Working aim

Keep the current aim in view when deciding what to do next. Use it to judge which changes in the situation matter. State it in plain language when starting a new phase or when new evidence changes what we are aiming for. Treat the aim as our best current understanding and revise it with the user as needed.

When the working aim changes, update the sentence directly below the visualization title in `index.html`.

# Interaction log

Keep `interaction-log.jsonl` up to date as we work on this project. It is the data source for the visualization’s interaction log tab.

Append one JSON object per exchange before wrapping up. Continue the numeric `id` sequence and summarize what the user asked and what the assistant did in `user` and `assistant`. Include steering messages that change the work. Use ISO 8601 UTC for `userAt` and `assistantAt` when exact message timestamps are available. Use `null` when they are unavailable and record when the exchange was observed in `observedAt` if possible. To capture that time close to the interaction, read the clock when you first see the message. Keep the log to concise summaries and avoid recording secrets.

When working in a local Codex thread, after appending the row run `node scripts/capture-timing.mjs <exchange-id>` with a short initial tool wait. Confirm it recorded the prompt timestamp, then leave it running as you send the final reply. The helper reads only the current thread's local log and writes the recorded prompt and final reply timestamps, matched by turn. Do not wait for your own final reply to be recorded before sending it. These timestamps measure the recorded messages and do not measure when the interface rendered them. If the local log is unavailable or cannot be matched, keep any missing timestamps null.

Flag a change in direction when a concrete result or observation visibly changes the next question. Briefly name what changed in the conversation and add a `turningPoint` note to the exchange where the change showed up. Keep this selective and base it on what the user said or did. Time gaps alone are not evidence of interest, waiting, or simmering.

A follow-up question or observation is also a sign the thread continued in the same direction. Notice these separately from turning points and distinguish exploratory follow-ups from routine operational requests when discussing interest.

When an exchange changes the visualization, capture the result when a browser is available. Save the capture as `screenshots/loop-<id>.png` and add its relative path as `screenshot` on that exchange. Omit the field when no capture exists.
