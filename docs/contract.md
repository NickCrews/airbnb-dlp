# Contract

What the library promises its users. [verification.md](verification.md) describes how each promise is checked.

The contract is the public modules directly in `src/`, the files in `contract/` and the design doc's "Public contract" section. Only the maintainer changes it. A change that keeps the contract is a patch release; [release.md](release.md) says how versions follow it.

## API

The exported API is declared in the public modules in `src/`: the entry points `index.ts`, `entry-native.ts` and `testing/index.ts`, and the modules they export, mainly `types.ts`, `errors.ts`, `reference.ts` and `stays.ts`. The entry points wrap `src/implementation/`, which does the work and is not part of the API. Removing or changing an export, or changing a field's type or meaning, breaks the contract.

## Data quality

The library works against airbnb.com today, at the levels the live check's tests set (`src/test/live/live-check.test.ts`), in the areas listed in `contract/reference-areas.ts`: the share of fetches that succeed per product, and the share of listings that carry each field (fill rates).

## Performance

Fetches are as fast as Airbnb allows, and no faster. `contract/benchmark.ts` sets the bar a change must meet against its base, measured on several runners: the live check passes on every runner, the change is refused no more often than the base, and it runs at least 0.9 times as fast.
