# Goal: landed

**Outcome.** This session's branch is on the trunk (the branch the remote's `HEAD` names), passed the gate, and no branch or worktree of it is left behind.

**Test.** `bun goals/land.ts [branch]` reads local git state and makes no network call. Its exit code is the state:

| Exit | State       | Next action                                          |
| ---- | ----------- | ---------------------------------------------------- |
| 0    | Landed      | none                                                 |
| 1    | NoTrunk     | `git remote set-head origin --auto`                  |
| 2    | NoBranch    | commit, push                                         |
| 3    | Uncommitted | commit                                               |
| 4    | GateRed     | `git push -u origin HEAD`, fix what the gate reports |
| 5    | NotPushed   | push                                                 |
| 6    | NotLanded   | `land <branch>`                                      |
| 7    | Ungated     | say how the trunk moved                              |
| 8    | LeftBehind  | remove the worktree, local branch and pushed branch  |
| 64   | usage       | name the branch                                      |

A branch counts as on the trunk when every commit has a patch-equivalent there (`git cherry`) or merging it would change nothing, so cherry-picks and squashes both count.

**/goal.** Paste this to start a session on it, or to finish one:

```
/goal `bun goals/land.ts <this session's branch>` exits 0. Get there yourself: commit, `git push -u origin HEAD`, `land <branch>`, then remove the branch's worktree and branches. Each FAIL line names the next action.
```
