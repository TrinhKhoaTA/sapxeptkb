# Weekly school timetable generator

## Web planner

From the project directory, run `node preview.mjs` and open
`http://127.0.0.1:4173`. The blank timetable starts with class `1A` and five
periods per morning and afternoon, Monday through Friday. Add more draft classes
in Settings. Click a period, enter the teacher and subject, and select
**Lock lesson**. Load your CSVs to replace the draft class sessions and enable
generation. Existing locks must match the class, period, teacher, and subject
in the CSVs. You can also use **Load example** to try the included data.

After loading the CSVs, the lesson editor lists eligible teachers and subjects.
Repeat as needed and select **Generate schedules**. Locked
lessons stay in place in every result and count toward weekly workloads. To
reuse a lesson from a result, click its period and lock the preselected teacher
and subject. Click a locked period to change or remove its lock.

Use the class dropdown and the **−** and **+** buttons above the timetable to
inspect each scenario. **Download CSV**
exports the selected scenario, including which lessons were locked. The search
runs in a browser worker and can be stopped. Very large exhaustive searches can
exceed browser memory. Use the CLI to stream a large exhaustive export when
there are no manual locks. The browser keeps uploaded CSVs and locks in the
current tab, so reloading clears the session.

Open **Teachers**, select a teacher, and click **Render** to see their class and
subject for each period of the selected scenario. Use **−** and **+** to review
the same teacher in other scenarios. Before generating, the teacher calendar
shows their locked lessons. Time rows use the morning and afternoon period
numbers from the class CSV.

### GitHub Pages

Copy the contents of this directory, including `.nojekyll`, to the root of
your separate GitHub repository. In **Settings → Pages**, select **Deploy from
a branch**, then select your publishing branch and **/ (root)**. The planner
uses relative URLs and needs no build step, server API, or dependencies on
GitHub Pages. Keep the bundled CSVs as sample data for a public repository.

## Command-line app

For a larger example, use the [20-class, 12-teacher test kit](test-kit/README.md).

Run this standalone command-line app with Node.js 20+ from the `trash` directory. Edit the two sample CSVs in Excel or another spreadsheet editor and save them as UTF-8 CSV.

```powershell
node schedule.mjs teachers.csv classes.csv --mode top > schedules.csv
```

Open `schedules.csv` and filter by `scenario`. Each row is one lesson and each scenario is a complete weekly timetable. Unused periods are free. In Windows PowerShell 5.1, use `node schedule.mjs teachers.csv classes.csv --mode top | Set-Content -Encoding UTF8 schedules.csv` for UTF-8 output.

## Teacher CSV

Use one row per teacher and subject. Use distinct teacher names or IDs for different people with the same name. A weekly workload of four Math lessons and six Literature lessons is entered on two rows.

| Column | Meaning |
| --- | --- |
| `teacher` | Teacher name or unique identifier |
| `is_gvbm` | `true` for a subject teacher (GVBM), `false` for a homeroom teacher (GCVN) |
| `subject` | Subject being taught |
| `lessons_per_class` | Number of weekly periods for this subject in each assigned class |
| `classes` | One owned class for a GCVN. For a GVBM, eligible class IDs separated by `|`. Blank leaves classes unrestricted. |
| `grades` | Optional eligible grade IDs separated by `|`. When both restrictions are filled, a class must meet both. |
| `class_count` | Optional number of eligible classes to assign. A blank assigns every eligible class. |

The scheduler tries every eligible class assignment for rows with a class quota. One teacher teaches a given subject in each assigned class. Every class period and teacher period can hold at most one lesson. Different homerooms can teach the same subject simultaneously. A subject teacher assigned two periods in each of three classes teaches six periods total. List every required subject in the workloads. If a quota allows several possible class assignments, classes left out of that assignment have no scheduled lessons for that workload.

## Class CSV

Use one row for each day and session a class attends. For example, give a class separate Monday `AM` and `PM` rows if it attends both sessions. Use only one row for an AM-only or PM-only day.

| Column | Meaning |
| --- | --- |
| `class` | Unique class identifier |
| `grade` | Grade identifier |
| `day` | `Mon`, `Tue`, `Wed`, `Thu`, `Fri`, `Sat`, or `Sun` |
| `session` | `AM` or `PM` |
| `periods` | Number of periods available that session, numbered from 1 |

Periods with the same day, session, and number run at the same time across classes.

## Output modes

- `--mode auto` is the default. It writes every valid schedule when there are at most 1,000, or the five highest-ranked schedules above that threshold. Set the threshold with `--limit`.
- `--mode all` streams every valid schedule. Large schools can produce very large output files.
- `--mode top` writes up to five globally highest-ranked schedules. Ranking minimizes gaps between a GVBM's lessons within each session, then repeated lessons of the same subject in a class on the same day. Ties follow search order.

The solver backtracks over class assignments and lesson placements. It can finish ranking early once it proves that five schedules reach the theoretical minimum score. Exact searches can take a long time on larger or tightly constrained inputs. To bound the number of valid schedules ranked in auto mode, pass `--scan 10000` or another value above `--limit`. When that cap is reached, the reported rankings cover the schedules examined. This cap counts solutions and does not bound the time spent searching for one. A zero-schedule result means the supplied workload and teaching periods cannot all be satisfied.
