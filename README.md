# pi-x

nifty [pi extensions](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md).

## Extensions

| Name                                   | Description                                                    |
| -------------------------------------- | -------------------------------------------------------------- |
| [task](./extensions/task/)             | `/task` — independently verified goal loops with retry backoff |
| [throughput](./extensions/throughput/) | Adds smoothed PP/decode throughput to Pi’s existing footer     |

The root package explicitly declares each extension’s `index.ts` entry point; helper and test modules are not extension resources. See each extension's README for usage and configuration.

## Installing

```bash
pi install git:github.com/cdaringe/pi-x
```

## Development

```bash
corepack pnpm install
npm run format
npm run format:check
npm run typecheck
npm test
npm run knip
```

Biome formats code and sorts object properties and TypeScript interface members. Knip checks for unused files, exports, and dependencies.
