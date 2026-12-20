# Command reference

Type commands in the Command Center (Office page). `Tab` completes, `↑/↓` browses history. Arguments with spaces go in "double" or 'single' quotes. Sensitive changes ask for confirmation: click **Confirm** or re-run with `--confirm`.

| Command | What it does |
|---|---|
| `/help [command]` | List commands or show help for one |
| `/clear` | Clear the terminal |
| `/status` | Project, agent and AI provider status |
| `/team` | Human team members |
| `/project` | Project information |
| `/activity [--limit 15]` | Recent activity log — flags: `--limit` |
| `/office` | Where every AI employee is and what it does |
| `/notifications` | Your unread notifications |
| `/task list [--status pending] [--owner name]` | List tasks — flags: `--status` (pending, in_progress, blocked, review, done), `--owner` |
| `/task mine` | Your tasks |
| `/task create --title "..." --owner "Name" --priority high [--due YYYY-MM-DD]` | Create a task — flags: `--title`, `--owner`, `--priority` (low, medium, high, critical), `--due`, `--description` |
| `/task assign TASK-001 --owner "Name"` | Assign a task to a member — flags: `--owner` |
| `/task update TASK-001 --status in_progress [--priority high] [--due YYYY-MM-DD] [--blocker "..."]` | Update a task — flags: `--status` (pending, in_progress, blocked, review, done), `--priority` (low, medium, high, critical), `--due`, `--blocker`, `--title` |
| `/task detail TASK-001` | Show one task |
| `/agent list` | AI employees |
| `/agent status [agent]` | Status of one or all agents |
| `/agent ask product "Analyze our project priorities."` | Ask an agent a question (real LLM call) — flags: `--task` |
| `/agent delegate operations "Prepare the next partner meeting checklist." [--task TASK-001]` | Delegate work to an agent — flags: `--task` |
| `/agent research technical "Compare options for the IPTEK solution"` | Research a topic from project data |
| `/agent report coordinator [--new]` | Show the latest report, or --new to generate one — flags: `--new` |
| `/agent history finance` | Recent jobs of an agent |
| `/agent job JOB-001` | Execution events of a job |
| `/agent retry JOB-001` | Retry a job waiting for a provider |
| `/agent cancel JOB-001` | Cancel a queued job |
| `/agent unblock technical` | Clear a blocked agent after fixing the cause |
| `/approval list` | Pending approvals |
| `/approval approve 3 --confirm` | Approve a pending action |
| `/approval reject 3` | Reject a pending action |
| `/proposal` | Proposal overview |
| `/proposal sections` | All proposal sections |
| `/proposal status [1.4 drafting]` | Status per chapter, or set a section status |
| `/proposal report` | Deterministic proposal progress report |
| `/finance` | Finance overview |
| `/finance budget` | RAB lines and budget rule checks |
| `/finance expense add --amount 150000 --category materials --description "..." [--date YYYY-MM-DD] [--source belmawa]` | Record an expense — flags: `--amount`, `--category` (materials, rental_services, transport, other, admin), `--description`, `--date`, `--source` (belmawa, university, other) |
| `/finance income add --amount 6000000 --source belmawa --description "..."` | Record received funds |
| `/finance expense list` | Expense records |
| `/finance summary` | Totals by category and source |
| `/ops` | Operations overview |
| `/ops meeting add --title "..." --start "2027-01-10 10:00" --end "2027-01-10 11:00" [--agents product,coordinator] [--location "Zoom"]` | Schedule a meeting (agents listed attend it in the office) |
| `/partner list` | Partner (mitra) list |
| `/partner add --name "..." [--owner "..."] [--contact "..."] [--status prospect] [--followup YYYY-MM-DD]` | Add a partner |
| `/partner followup 1 --date YYYY-MM-DD [--note "..."] [--status contacted]` | Set next follow-up and log a note |
| `/social` | Social media pipeline |
| `/social calendar [--month 2027-01]` | Publication calendar |
| `/social content create --title "..." [--platform instagram] [--format reel] [--date YYYY-MM-DD] [--caption "..."]` | Create a content idea/draft |
| `/social content status 3 approved \| published --url https://...` | Move content through draft → review → approved → published |
| `/tech` | Technical overview |
| `/tech backlog` | Technical backlog |
| `/tech issue create --title "..." [--type bug] [--priority high] [--assignee Fawwaz]` | Create a technical issue |
| `/tech issue update ISS-001 --status testing [--test "passed on Chrome"]` | Update a technical issue |
| `/intel risks` | Deadline risk levels (rule-based) |
| `/intel briefing [member] [--ai]` | Daily briefing from project records |
| `/intel next [member]` | What should we do next? (top 3, rule-based) |
| `/evidence list [--status verified]` | Evidence Vault items |
| `/evidence coverage` | Which proposal sections have verified evidence |
| `/exec run <agent> "instruction"` | Give an AI employee a multi-step assignment (plans, uses tools, saves verified files) |
| `/exec status` | Recent executions and their status |
| `/kb search <words>` | Search the PKM-PI Knowledge Base (with page citations) |
| `/provider status` | Free LLM provider status |

Agent IDs: `product` (Nara), `operations` (Raka), `finance` (Sena), `technical` (Bima), `coordinator` (Lumi). Aliases: pm, ops, fin, tech, coord.
