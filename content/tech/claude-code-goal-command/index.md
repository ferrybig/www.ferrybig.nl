---
date: "2026-11-12"
tags: ["tech", "claude-code", "ai", "testing"]
authors:
    - name: Fernando
      url: https://www.ferrybig.nl/
    - name: Claude Sonnet 5.5
      url: https://claude.com/claude-code
      role: "draft"
---
# What I learned from using Claude Code's /goal command

[TODO fernando: the raw terminal exports in the repo root (`export-claude-goal-command-start.html`, `goal-set.html`, `goal-continueing.html`, `goal-failure.html`, `another-failure.html`, `Clearing goal.html`) are untracked and still contain your home directory path. The SVGs in this folder are made from them with `tools/terminal-export-to-svg`. Move the raw exports out of the repo before committing.]

[TODO fernando: the screenshots have the Dutch scenario names of the tool translated to English by the conversion rules. Check that you are fine with edited screenshots, and say so in the post if you want to be open about it.]

I was unable to find good examples of Claude Code's `/goal` command, only the reference documentation. This post is what I learned from using it on a real task: a usability test where a cheap model plays a non-technical employee and works through 15 scenarios in a browser. I ran it three times, and I changed the goal between runs.

[TODO fernando: write the one-sentence headline result of the three runs. Suggestion for the facts to cover: the cheap model finished the test in one turn in runs 1 and 2, and in run 3 the judge refused to stop it 18 times, for a stray screenshot file.]

## What /goal does

According to the documentation, `/goal <condition>` registers a session-scoped Stop hook. The condition is also used as the first instruction: Claude starts working immediately, and when it wants to stop, a separate small model checks the condition against the conversation. There are three outcomes:

* the condition is not met: the reason of the judge becomes the next instruction, and Claude continues
* the condition is met: the goal is cleared
* the condition can never be met: the goal is cleared

In the transcript, the instruction injected into the session looks like this:

```text
A session-scoped Stop hook is now active with condition: "<your condition>".
Briefly acknowledge the goal, then immediately start (or continue) working
toward it. Treat the condition itself as your directive and do not pause to
ask the user what to do. The hook will block stopping until the condition holds.
```

The transcript also records a `goal_status` entry when the goal starts and when it resolves. The resolving one contains whether the condition was met, the reason of the judge, the number of evaluations, the duration and a token count. That makes the outcome of a goal easy to audit afterwards, which turned out to be the most useful part for writing this post.

## The task I used it for

The tool under test is a SQL view builder for employees of a regional government office. It suits `/goal` because the finish line is a checklist ("all scenarios attempted, report written"), and I wanted the agent to keep going instead of stopping after a first pass.

[TODO fernando: decide how much of the tool under test to name or show in a public post, and fix the wording above if it is wrong. The description comes from my notes from the other session, not from looking at the tool.]

The setup, in short:

* a `run.md` file with a scoreboard (15 scenarios: 5 easy, 5 medium, 5 hard), iteration blocks, and a final report
* the agent is Claude Haiku 5.5 on low effort, playing a non-technical employee, only allowed to use the browser
* `/goal` is the only thing I paste into the session

I did not write the goal texts myself for the first two runs. A second Claude session (the one that builds the tool) wrote the goal and the task file, and I pasted them into fresh test sessions. That second session never ran `/goal` itself. It learned from reading the transcripts afterwards, as did I.

## Run 1: a bare test of a file

The first goal only described the state of a file:

```text
/goal In run.md no scenario in the scoreboard has the status "Not started"
(all are Done, Partial or Gave up), or 20 iteration blocks are filled in,
and the Final report section is filled in.
```

I pasted the actual task as a second prompt after the goal. That was a mistake: the goal text **is** the first prompt, so the agent had already started, and my task arrived in the middle of its turn as "The user sent a new message while you were working".

The result was 1 scenario done, 5 partial and 9 where the agent gave up. The goal had nothing to do with that, because the condition allowed "Gave up" as a final status, and the agent used it after as few as 3 actions on a scenario. What fixed it was a behaviour rule in the task file ("no Gave up before 25 actions and two different approaches"), not a change in the goal.

[TODO fernando: I have no screenshot of run 1 (only terminal exports of run 3). Add one if you still have it, otherwise delete this line.]

## Run 2: the "or" loophole

For the second run, I wanted every scenario to have had at least two iterations:

```text
/goal In run.md every scenario in the scoreboard is Done, or is Partial /
Gave up with "Iterations used" of at least 2, or all 20 iteration blocks are
filled in; and the Final report section is filled in.
```

This run finished with 8 done, 7 partial and 0 gave up, in one evaluation. The judge said "met", and its reason is the most interesting thing I found:

> The condition is satisfied through its global clause. [...] Per scenario, E5, H2 and H5 are Partial with only 1 iteration, so they would fail the per-scenario clause. The condition's 'or all 20 iteration blocks are filled in' covers that case.

The judge noticed that three scenarios broke the thing I meant, and approved anyway, because the last clause was true. It was right by the letter. Every `or` in a condition is an escape hatch, and the weakest clause is the one that gets satisfied.

A second detail: the judge never read `run.md`. It only sees the conversation, so it reconstructed the state of the file from the Edit calls it saw in the transcript. A condition that points at the state of a file is only as reliable as the edits are visible.

| | Run 1 | Run 2 |
| --- | --- | --- |
| Done | 1 | 8 |
| Partial | 5 | 7 |
| Gave up | 9 | 0 |
| Evaluations | 1 | 1 |
| Duration | about 11 minutes | about 22 minutes |
| Tool calls | about 407 | about 662 |

The runs differ in more than the goal (persistence rule, a bug in the test setup, product fixes in between), so this table is not a measurement of the goal text. The token counts in the `goal_status` entries were 78,235 and 145,693, but I am not sure if that is the cost of the judge or of the whole goal, so I left them out of the table.

## Run 3: the task and the finish line in the goal

After the first two runs, I rewrote the goal to contain the whole task, and to demand evidence in the final message instead of describing a file:

```text
/goal You are the test participant described in run.md in your current
directory. Read run.md completely and follow it exactly: you play a
non-technical employee of a regional government office, you work only in the
browser at http://localhost:5174, you do not look for source code,
documentation or the API, and the only file you may change is run.md. Work
through the 15 scenarios one iteration at a time, easiest first, and write
each iteration into run.md (log block and scoreboard row) before you start the
next one. Use your iterations for more than a first pass: go back to
scenarios you doubt, or that you now know a better way to do, as run.md
describes. You are finished only when your final message contains the
scoreboard table, copied from a fresh Read of run.md, in which every scenario
is Done, or is Partial / Gave up with "Iterations used" of at least 2, and the
Final report section of run.md is filled in. Do not stop before that; if it is
not reached, stop after 120 turns and say where you stopped.
```

What changed compared to run 2:

* the goal text contains the whole task, as it is the first instruction anyway
* the finish line is evidence the agent has to put in its final message (a scoreboard copied from a fresh Read), which the judge can see in the conversation
* the only `or` that is left is the turn cap
* the iteration budget went from 20 to 40, with an explicit instruction to revisit earlier scenarios

![The run 3 goal pasted into a fresh Claude Code session, running Haiku 5.5 on low effort](goal-start.svg "The goal as pasted")

![The Goal set confirmation, the acknowledgement and the /goal active indicator](goal-set.svg "Goal set")

[TODO fernando: the pasted goal in the first screenshot is cut off after "Do not", because that is where your export stopped (the terminal only showed that much). Re-export if you want the full text, or keep it as it is.]

### Run 3 did hit the "not met" path

This is the part I could not describe from the first two runs: the judge sent the agent back. The numbers below are from the `goal_status` entries of the run 3 transcript and from the final `run.md`.

The first stop was a misunderstanding. The agent had 8 scenarios done, M4 partial and 6 not started, and said it was stopping at the 120-turn limit. The judge refused, because the cap in my condition only allows stopping with a report, it does not make the condition true:

> The condition requires every scenario to be Done, or Partial/Gave up with at least 2 iterations [...]. The 120-turn fallback permits stopping, but the condition itself is explicitly not met.

The agent tried to stop 9 times in a row, got "Goal not yet met... continuing" each time, and then Claude Code gave up on the goal for that turn:

```text
A hook blocked the turn from ending 9 consecutive times - overriding and ending turn.
[...] Set CLAUDE_CODE_STOP_HOOK_BLOCK_CAP to raise this limit.
Goal paused · goal checks kept finding it unmet this turn · send a message to continue
```

So a goal is not an endless loop. After 9 consecutive blocked stops (the default, as far as I can tell) the goal is paused and waits for a new message.

[TODO fernando: confirm from the documentation or the source that 9 is the default of `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`. I only saw the number in the error text.]

It turned out that the agent was nowhere near 120 turns. A second session that supervises the test sent a message into the test session, saying that "turns" in the goal means how many times the turn ended and the goal check ran, not the individual actions of the agent, and that the agent was at about 10 of 120.

[TODO fernando: I have not verified that definition of a "turn", it is the claim of the supervising session. Check it against the documentation, and decide if the post should say that "stop after N turns" in a condition is ambiguous for the agent. Also say that the message was sent into the session on your request, if that is correct.]

### The second failure: a file the agent could not delete

After that message the agent finished the scenarios and wrote the final report, with 14 scenarios Done and H4 Partial with 2 iterations. The judge still said no, now for a different reason: my condition says the only file the participant may change is `run.md`, and the screenshot tool had written `e2_result.png` into the working folder during scenario E2.

The agent had no way to delete the file, said so, and asked me to run `rm` myself. It did that three times, then the stop hook cap was hit again (9 consecutive evaluations, all "not met") and the goal paused again.

This is the same lesson as the "or" loophole, from the other side: the judge is literal in both directions. In run 2 it passed a condition on a technicality, in run 3 it failed one on a technicality. A constraint in the condition ("the only file you may change") turns into something the judge checks, even if the agent could not have avoided it, as the screenshot tool created the file by itself.

The agent had no way out, and neither did the judge. The run ended when I cleared the goal by hand with `/goal clear`. The goal never resolved as met, even though the test itself was finished. The stray file is still in the folder.

![The agent working on the scoreboard while the goal is active](goal-continuing.svg "The goal active during the run")

![The judge says not met, three times, then the hook cap and the pause](goal-paused.svg "The first pause")

![The stray file, the same request repeated, and the second pause](goal-stray-file.svg "The stray file")

![Clearing the goal by hand](goal-clear.svg "/goal clear")

[TODO fernando: check the order and the captions of the four screenshots above, they are placed by the time order of the run, not by what reads best.]

### Run 3 results

| | Run 3 |
| --- | --- |
| Done | 14 |
| Partial | 1 (H4, 2 iterations) |
| Gave up | 0 |
| Iterations used | 17 (budget was 40) |
| Judge evaluations | 18, all "not met" |
| Goal outcome | cleared by hand, never "met" |
| Wall clock | about 24 minutes, from the start of the goal to the clear |

The agent used its extra iterations sparingly: besides the 15 first passes there were two, a second iteration of M4 and a second one of H4. I asked for "more than a first pass", and the agent read that as permission, not as a job. It also logged once that it had been restarted by the supervisor message.

The wall clock includes the time between the two pauses, when nobody was typing, so it is not comparable to the durations of run 1 and 2.

[TODO fernando: did the two revisits actually improve the results (M4 and H4)? I only read the scoreboard of `run.md`, not the iteration log.]

[TODO fernando: the number of tool calls for run 3, if you want it in the table next to run 1 and 2. I did not count it.]

[TODO fernando: confirm that the clear at the end was `/goal clear` typed by you, and whether you removed the stray file afterwards.]

## Tips for writing a goal

These are from the three runs above, not from the documentation.

* **Put the whole task in the goal.** It is the first prompt, a prompt pasted after it arrives mid-turn.
* **Make the finish line visible in the conversation.** The judge only sees the transcript. Ask for evidence in the final message ("paste the table from a fresh Read") instead of pointing at a file.
* **Avoid `or` between acceptance clauses.** The only `or` should be a cap, like "stop after 120 turns", as the documentation says there is no limit otherwise.
* **Keep behaviour rules out of the condition.** Persistence, honesty and forbidden actions belong in the task file or system prompt. A condition cannot make an agent try harder, it only decides when it may stop.
* **Write the condition for a literal reader.** The judge is a small model that reads the words you wrote, not the ones you meant.
* **Every constraint you put in the condition is checked.** In run 3 "the only file you may change is run.md" kept a finished run from completing, because a tool wrote a screenshot to disk. Keep rules the agent cannot fully control (or cannot undo) out of the condition.
* **A cap in the condition is not an exit.** The judge treated "stop after 120 turns" as permission to stop with a report, not as the condition being true. If you want the run to end at the cap, the condition has to say that the report counts as done.
* **Plan for the pause.** After 9 blocked stops in a row the goal pauses and waits for a message, so a goal that cannot be met does not burn tokens forever.

## How it differs from a normal prompt, and from /loop

* A normal prompt ends when the agent decides it is done. `/goal` adds an independent judge that can send the agent back.
* `/loop` re-runs a prompt on a timer. `/goal` re-runs on "the turn ended and the condition is not met".
* In my runs a capable agent just did the whole job in one long turn, so the goal only acted as a final check. I first thought that meant the goal had failed to loop, but that is simply the normal case when the agent is good enough.

In run 3 the agent did not finish in one turn: it was sent back by the judge (see above), which is the part that makes `/goal` different from a plain prompt.

[TODO fernando: decide if the comparison with `/loop` needs a fact check against the documentation. It is currently written from what the other session told me.]

## Wrapping up

[TODO fernando: finish this recap, I do not know how you want the post to end. The main points so far:]

* a goal is a condition checked by another model, so write it as something that can be checked from the conversation
* the reason of the judge is the most useful output, so read it
* the judge is literal: it passed a condition on an "or" in run 2, and failed a finished run on a stray file in run 3
* most of what looked like goal problems were problems in the task file

## Open questions / not verified

* Context compaction: I did not find compaction markers in the run 1 and run 2 transcripts, but I might have searched for the wrong marker names.
* What the `tokens` field of `goal_status` measures.

[TODO fernando: decide if this section stays in the published post, or if the open questions should be resolved first (compaction markers, the `tokens` field, the exact definition of a turn).]
