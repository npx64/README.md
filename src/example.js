export default `<div align="center">

# :telescope: Parallax

**Find slow database queries before your users do.**

![Build](https://img.shields.io/badge/build-passing-2da44e) ![Coverage](https://img.shields.io/badge/coverage-94%25-2da44e) ![License](https://img.shields.io/badge/license-MIT-0969da)

[Install](#install) · [Usage](#usage) · [How it works](#how-it-works)

</div>

> [!NOTE]
> Parallax is a made-up project. This example shows what GitHub can render, so edit anything you like.

## Install

\`\`\`bash
npm install --save-dev parallax
\`\`\`

## Usage

\`\`\`ts
import { watch } from 'parallax';

const monitor = watch(db, { slowerThan: 50 });
monitor.on('slow', ({ sql, ms }) => console.warn(\`\${ms} ms\`, sql));
\`\`\`

| Option | Type | Default | Description |
| :-- | :-: | --: | :-- |
| \`slowerThan\` | \`number\` | 100 | Threshold in milliseconds |
| \`sample\` | \`number\` | 1 | Share of queries to record |
| ~~\`verbose\`~~ | \`boolean\` | | Removed in v2 |

> [!WARNING]
> Sampling below 0.1 can hide rare but very slow queries.

## How it works

Each query is timed, normalised and grouped. The score is $s = \\\\bar{t} \\\\cdot \\\\log_2(n)$, where $n$ is how often it ran[^1].

\`\`\`mermaid
graph LR
  A[App] --> B[Parallax]
  B --> C[(Database)]
  B --> D[Report]
\`\`\`

<details>
<summary>Which databases are supported?</summary>

- PostgreSQL 13 and later
- MySQL 8
- SQLite, in <kbd>WAL</kbd> mode

</details>

## Roadmap

- [x] Query grouping
- [x] Flame graphs
- [ ] Hosted dashboard

[^1]: Counts reset every hour.
`.replaceAll('\\\\', '\\');
