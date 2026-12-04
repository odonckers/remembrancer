# Design skills

Three MIT-licensed design skills, copied in so every agent that works on this repo has them. Each folder keeps its upstream `LICENSE`.

| Skill | Upstream | Commit |
| --- | --- | --- |
| `hallmark` | [Nutlope/hallmark](https://github.com/Nutlope/hallmark) `skills/hallmark` | `04977e1` |
| `taste-skill` | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) `skills/taste-skill` | `952435f` |
| `ui-ux-pro-max` | [nextlevelbuilder/ui-ux-pro-max-skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) `.claude/skills/ui-ux-pro-max` | `6bebbb9` |

Checks to run before a dashboard change ships:

```sh
node .claude/skills/hallmark/scripts/sloplint.mjs src/http/public/index.html
```

To update, run `scripts/update-skills.sh`, read the diff, and commit it as `chore(skills): update design skills`.
