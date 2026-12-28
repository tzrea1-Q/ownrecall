# Build the local program

[简体中文](build.zh-CN.md) · [Guides](README.md) · [Install a ready-made ZIP](start.md#install)

The repository root is the product. Use **main** for changes. To reproduce an older release, select its tag and follow the instructions in that snapshot.

| Source in front of you | How to start |
| --- | --- |
| Current clone or GitHub **Code → Download ZIP** | Open the directory containing `build.py` and `SOURCE.sha256`. Use the commands below. |
| A standalone source ZIP made from this checkout | Enter `OwnRecall_Alpha_Source`. [BUILD.md](../BUILD.md) has the same offline build steps. |
| [Published v0.1.0-alpha.1 sources](https://github.com/tzrea1-Q/ownrecall/blob/v0.1.0-alpha.1/README.md#build-from-source) | Follow the frozen build instructions there. The original package uses `SHA256SUMS` and predates `npm run check`. Send any change to `main`. |
| `OwnRecall_Local_Alpha.zip` | [Install and open the program](start.md#install). No build required. |

## Rebuild from main

Use a trusted checkout on macOS or Linux, Node.js 24.12–24.x with built-in TypeScript and SQLite enabled, npm, Python 3.12, a POSIX shell, `shasum` and `unzip`. The locked install fetches Zod 3.25.76 if uncached. The remaining steps need no network or private data.

~~~sh
shasum -a 256 -c SOURCE.sha256 &&
  npm ci --ignore-scripts --no-audit --no-fund &&
  npm run check
~~~

For the reviewed source, expect all checks to pass. The tests run the actual program on synthetic records. For a copy to keep, choose a new path. The builder refuses to replace an existing file.

~~~sh
LAB=$(mktemp -d) && printf '%s\n' "$LAB" &&
  python3 -I -B build.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  python3 -I -B verify.py "$LAB/OwnRecall_Local_Alpha.zip" &&
  unzip -q "$LAB/OwnRecall_Local_Alpha.zip" -d "$LAB" &&
  cd "$LAB/OwnRecall_Local_Alpha" &&
  node ownrecall.mjs self-check
~~~

Expect `PASS verify` followed by a result containing `"ok":true`. Open `START_HERE.md` in the program directory. The generated `ownrecall.mjs` exists only in the built program. Terminal prompts and example quotes are Chinese. [Try a project](start.md#sample) with `BASE="$LAB"` instead of the guide's default location, including when you reopen it.

## Test an edit

After installing the locked dependency, run `npm run check:changes` on trusted local changes. This runs the synthetic CLI, citation and revocation checks against the current build inputs without changing either manifest. The test uses files named in `PRODUCT.sha256`. Newly added program files must first be included in the reviewed build inputs. A behavior test cannot approve an archive. Run `npm run check` separately for the full checks.

## What the checks protect

- [app/](../app/) contains the TypeScript CLI, local vault and contracts. [support/](../support/) provides the packaged guides and forwarding modules. The launcher loads [the Alpha entry](../app/preview/alpha.ts). Other parsers and servers in shared modules are outside this release. The [P3.2 archive](research.md) contains the script and 152 synthetic examples used to fit the intent coefficients.
- `SOURCE.sha256` lists reviewed build inputs. Run `python3 -I -B scripts/source.py NEW.zip` at the root to export only those inputs plus the manifest. Rebuild from that copy in an empty directory. Do not use this archive to infer what GitHub includes in a whole-tree source download.
- `PRODUCT.sha256` covers every program file, including the Zod MIT license. The verifier runs code after comparing the complete file set. Use trusted sources only. Compression may change a ZIP digest even with identical contents. `release.json` pins the separately published download for the [one-time check](start.md#check).
- Changes to reviewed inputs should trip the matching checks. Describe the expected differences in a PR. Keep old downloads unchanged. See [contributing](../CONTRIBUTING.md) and [validation](validation.md).
