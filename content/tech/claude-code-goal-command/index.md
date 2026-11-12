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
# When Claude Code's /goal command is useful

I was unable to find good examples of Claude Code's `/goal` command, only the reference documentation. Then I had a task where it worked great, so this is a short field report of what that use case looks like.

[TODO fernando: the raw terminal exports in the repo root are untracked and still contain your home directory path. The screenshots in this folder are made from them with `tools/terminal-export-to-svg`, move the raw exports out of the repo before committing. Remove this line when done.]

## The use case: many small steps, in any order

I had a usability test: a cheap model (Claude Haiku 5.5 on low effort) plays a non-technical employee of a government office, and works through 15 scenarios in a browser. After every scenario it writes a log block into a markdown file.

That is a task I want done with low effort, step by step. The order does not matter, and some scenarios are allowed to fail. What I do care about is that the agent does not stop after scenario 8 and says "done". A normal prompt ends when the agent decides it is finished, and sometimes that is too early.

`/goal` adds an independent check. You give it a condition, and when the agent wants to stop, a separate small model reads the conversation and decides if the condition holds. If not, the agent gets the reason as its next instruction and continues. You only describe when you are done, not how to get there.

## Three runs

| Run | How I started it | Result |
| --- | --- | --- |
| 1 | Task as a normal prompt, goal set a few seconds later | The agent did everything in one turn, the judge checked once and said done |
| 2 | Only a goal, with an "or" in the condition | Done in one turn, the judge passed it on a loophole |
| 3 | The whole task and the finish line in the goal | The judge said "not met" 18 times |

Run 1 taught me that a capable agent just finishes in one turn. That works fine, `/goal` was only a final check here, but it is not a guarantee: the agent also gave up on 9 of the 15 scenarios, which no goal can fix, only the instructions in the task file can.

Run 2 taught me that the goal text **is** the first prompt: the command starts working on it immediately. In run 3 I put the whole task in the goal, and gave it a finish line that must show up in the conversation:

```text
You are finished only when your final message contains the scoreboard table,
copied from a fresh Read of run.md, in which every scenario is Done, or is
Partial / Gave up with "Iterations used" of at least 2, and the Final report
section of run.md is filled in. Do not stop before that; if it is not reached,
stop after 120 turns and say where you stopped.
```

![The goal set in a Claude Code session, with the acknowledgement and the /goal active indicator](goal-set.svg "Goal set")

[TODO fernando: the screenshots have the Dutch scenario names of the tool translated to English by the conversion rules. Decide if you want to say so in the post.]

## The judge is very literal

This is the part I would have liked to know in advance. The judge only sees the conversation, and it reads the words you wrote, not what you meant.

* **It can pass too easily.** In run 2 the condition said every scenario had two iterations, "or all 20 iteration blocks are filled in". Three scenarios broke my rule, and the judge noticed, and still passed it because the last clause was true. Every `or` is an escape hatch.
* **It can refuse too long.** In run 3 the agent finished 14 of 15 scenarios, and the judge still said no, because my condition says the only file the agent may change is `run.md`, and the screenshot tool had written a PNG into the folder. The agent could not delete it, and told me so again and again.
* **A cap is not an exit.** The agent believed it hit "120 turns" after about 10 turns, stopped, and the judge refused that too: the cap only allows stopping with a report, it does not make the condition true.

![The agent asks for the stray file to be deleted, the judge keeps saying not met, and Claude Code stops blocking](goal-stray-file.svg "The stray file")

It does not loop forever either. After 9 blocked stops in a row Claude Code printed "Goal paused" and waited for a message. In the end I cleared the goal by hand with `/goal clear`.

[TODO fernando: I only saw the number 9 in the error text. Confirm it is the default of `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`, and confirm that a "turn" in a goal means a finished turn plus a goal check, not a single tool call. The second one is the claim of another Claude session, not verified.]

## Tips

* Put the whole task in the goal, it is the first prompt anyway.
* Make the finish line visible in the conversation. Ask for evidence in the final message ("paste the table from a fresh Read") instead of pointing at the state of a file.
* Avoid `or` between acceptance clauses.
* Keep rules the agent cannot control out of the condition, they will be checked too.
* Keep behaviour rules (try harder, no giving up too early) in the task file. The goal decides when it may stop, not how hard it tries.
