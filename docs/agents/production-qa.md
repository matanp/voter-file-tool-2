# Browser QA on deployed sites

When driving a browser against production or a Vercel preview, open every new tab's first URL with `?qa_agent=1` (e.g. `https://opensourcepolitics.online/?qa_agent=1`). The flag tags that tab's PostHog events so the project's test-account filter drops them from analytics. It sticks to the tab across navigations, so you don't need it on every URL, only the first one in each new tab.

## Generating reports in production

When a production check needs a report, generate it without asking. It adds a row to the signed-in user's Reports list and a file in storage, and leaves voter and committee data alone.

- **Never run a voter import.** It goes through the same endpoint and job queue, but it changes voter records.
- **Keep it small:** one report at a time, with the narrowest scope that proves the check. The report server is short on memory, so go countywide only when size is what you're checking.
- **PDF by default.** Opening an XLSX downloads voter data to the user's machine, so use one only when the check is about XLSX. Before clicking a report row, read its link's extension (`new URL(a.href).pathname`): PDFs open in a tab, XLSX files download at once.
- **Absentee reports** need a CSV upload: use made-up rows.
- **Name it `QA PR<N> <what>`**, keep it private, and name it in your result so the user can delete it. Use Try again, rename and delete only on reports you generated.
- **Wait for any report-server deploy to finish.** If a report fails, find out why before trying once more.
