# Open technical debt

| Area | Outstanding work | Acceptance |
| --- | --- | --- |
| CRLF input | Handle a native disk read that fails before the editor normalizes a CRLF drawing. | A read-only request returns the scene or actionable diagnostics without rewriting the file. |
| Plain JSON | Extend format verification beyond native apply and the first save after opening. | Cover adapter edits and subsequent saves without changing global plugin preferences. |
| Visual checks | Replace estimated frame-title bounds and account for rotated objects and stroke jitter. | Compare known collisions and near misses with native renders in both themes. |
| Markdown embeds | Surface the difference between live block text and link-only exports. | When a preview contains a link in place of the embedded content, report that limitation to the caller. |
