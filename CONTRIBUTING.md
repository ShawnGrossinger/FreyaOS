# Contributing to FreyaOS

FreyaOS is meant for anyone who wants it, on many kinds of machines, and to
be worked on for decades. Help is welcome. This page says how the project
works, what a change has to carry, and the one step that comes before your
first pull request.

## Before your first pull request: the CLA

FreyaOS is licensed under the GNU General Public License, version 2 or (at
your option) any later version (`GPL-2.0-or-later`; see `LICENSE`).

Outside contributions are accepted under a Contributor License Agreement
(CLA). You keep the copyright in what you write. The CLA gives the project a
license to your contribution, and lets it license your contribution along with
the rest of FreyaOS under the license it uses then or any license the Open
Source Initiative approves (and documentation, pictures and other media under
CC BY-SA 4.0). That way FreyaOS can be offered under more than one license
later without asking every contributor again. The project can't put your
contribution under a proprietary license.

There are two versions, both adapted from the Harmony agreements:

- [`docs/CLA/FreyaOS-Individual-CLA.md`](docs/CLA/FreyaOS-Individual-CLA.md),
  for a person contributing their own work. Everyone who contributes signs
  this one.
- [`docs/CLA/FreyaOS-Entity-CLA.md`](docs/CLA/FreyaOS-Entity-CLA.md), for a
  company or other organization whose people contribute as part of their
  work. It is signed as well as the individual one, not instead of it.

The CLA is a legal agreement: read it before you sign it.

### Signing as yourself

When you open your first pull request, a bot comments on it with a link to the
Individual CLA. Read the CLA, then post this comment on the pull request:

```
I have read the FreyaOS Individual CLA and I hereby sign it
```

The bot records the signature and marks the pull request's CLA check as
passed. You sign once; it covers your later pull requests too. If the check
doesn't update, comment `recheck`.

The record is `signatures/cla.json` on this repository's `cla-signatures`
branch, so anyone can see it. It keeps your GitHub username and account
number, a link to your comment and its time, the pull request, and the
version of the CLA and the SHA-256 hash of its text. Nothing else about you.

Everyone who wrote part of a pull request signs, and so does whoever opened
it. The bot checks the author of every commit, as GitHub links it to an
account, and the opener. So:

- A commit whose author email isn't linked to a GitHub account can't be
  checked. Add the email to your account (Settings, then Emails), or make
  the commit again with an email that is.
- People named in a commit's `Co-authored-by:` line sign too, with the same
  comment on the pull request. The bot doesn't check these; the maintainer
  does, by hand, before merging.

The bot is [`.github/workflows/cla.yml`](.github/workflows/cla.yml) and
[`.github/cla/cla.js`](.github/cla/cla.js). It never runs anything from a
pull request; `make test` tests it.

If you are under 18, a parent or guardian signs for you, on paper: they fill
in the form at the end of the Individual CLA, sign it, and email it to
shawn.grossinger@gmail.com with your GitHub username. Anyone else who would
rather sign on paper can do the same. The maintainer adds paper signatures to
the record by hand.

### Signing for a company or organization

If you contribute as part of your job, or your employer may own what you
write (many employment contracts say so, even for work done in your own
time), your employer must agree first (Section 3(c) of the Individual CLA).
The way to do that here is the Entity CLA:

1. Someone with the authority to sign agreements for the organization fills
   in the form at the end of the Entity CLA, lists in its attachment the
   people who will contribute, with their GitHub usernames, and signs it.
2. They email it to shawn.grossinger@gmail.com.
3. The people listed then sign the Individual CLA on their pull requests, as
   above.

To add or remove people later, the organization emails a new list.

### Work you didn't write

The CLA covers work you own. If a pull request contains anything you didn't
write yourself, say so; you may still be able to submit it.

- **From another project or person:** put it in a commit of its own, apart
  from your own work, whose message starts `Submitted on behalf of a third
  party:` and names whose it is. In the pull request, say where it came from
  (a link), who owns it, its license, and anything else you know of that
  restricts it (patents, trademarks, other agreements). Keep its copyright and
  license notices. FreyaOS can take it only if its license can be combined
  with GPL-2.0-or-later.
- **Written with an AI tool:** say in the pull request which parts, and which
  tool. Whether anyone owns the copyright in machine-written code is
  unsettled, so the CLA can't be assumed to cover it, and the project records
  where its code came from. You are still answerable for it: you have read it,
  you understand it, and the tool's terms let you submit it.

If you're not sure whether something counts, ask in an issue first.

## Where the design lives

- `docs/Manifesto v2.docx` is the design. Where any other document
  disagrees, the manifesto wins. Its Section XI is the roadmap.
- `docs/FreyaOS Development Journal.docx` records every change: what was
  done, the evidence for it, what went wrong, and what was learned. Each
  change to the system is an entry.
- `README.md` is the system as it is now: how to build it, test it and run
  it.

A change that goes against the manifesto starts as a proposal to change
the manifesto, not as code.

## Building and testing

The tools and commands are in the README's Building section. In short,
from `build/`:

```bash
make test        # every test case; all must pass
make reproduce   # a second build elsewhere must give the same image
```

The same two run on GitHub for every push and pull request
(`.github/workflows/test.yml`).

## What a change carries

- **Its tests.** A new behaviour comes with a self-test in the kernel or a
  case in `build/test.sh`, or both, and a broken version of it should fail
  them (the journal records these mutation tests).
- **The license line.** Every source file starts with
  `SPDX-License-Identifier: GPL-2.0-or-later`, in that file's comment
  syntax (after the `#!` line in a script). `make test` checks it.
- **A reason for every `unsafe`.** Each `unsafe` block in the kernel has a
  `// SAFETY: [category] ...` comment directly above it, saying why it is
  sound. `make test` checks it; `make unsafe` lists them all.
- **No new ambient authority.** Nothing gets power it wasn't handed as a
  capability: no global switches, no "root", no device reached without a
  capability that names it.
- **Builds that repeat.** Nothing of the builder's machine (paths, times,
  names) may reach the image.

## Testing on real machines

FreyaOS runs from a USB stick and is tested on machines people also use for
other things. So:

- Nothing that can write to a disk is run on a machine whose data matters.
  FreyaOS doesn't write to disks today; storage (Phase F) is developed on
  QEMU's emulated disk and spare machines only.
- On a machine's TPM, only operations that don't outlast a reboot: reading
  PCRs and extending them. Never taking ownership, clearing it, or writing
  its non-volatile memory.
- `build/write-usb.sh` refuses anything that isn't an unmounted USB disk,
  and asks before writing.

## Reporting a security problem

Not in a public issue: see `SECURITY.md`.
