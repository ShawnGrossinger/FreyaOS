# Security policy

## What FreyaOS is today

FreyaOS is an operating system under development. It is not yet meant to
protect real data: it runs from a USB stick or in QEMU, keeps nothing
between boots, and has no network. Its design (`docs/Manifesto v2.docx`)
says what it will promise; its README and development journal say what is
built and tested so far.

Only the `main` branch is supported. There are no releases yet.

## Reporting a vulnerability

Please report it privately, through GitHub: on the repository's
**Security** tab, choose **Report a vulnerability**. Don't open a public
issue for it.

Say what you found, which commit, and how to reproduce it (a `make test`
case, a `FREYA_DEMO`, or the steps in the shell, if you can). This is a
project with one maintainer, so replies come as soon as they can, not on a
schedule; a report will be acknowledged, and its fix recorded in the
development journal, with credit if you want it.

## What counts

Anything that breaks a promise the design makes, or the code already keeps,
for example:

- a process doing something it holds no capability for, or keeping
  authority after it was revoked;
- a process reading or writing memory that isn't its own, or crashing or
  hanging the kernel from user space;
- an audit chain changed without the kernel's, the shell's or the build
  machine's verifier noticing, or, with a TPM, without PCR 15 showing it;
- the kernel sending a TPM anything but PCR reads and extends, or
  continuing to talk to one after an error;
- a build that doesn't repeat byte for byte with the pinned compiler.

Out of scope, as the manifesto's threat model (Section I) says: attacks that
need physical access to the machine, firmware below FreyaOS, and hardware
faults. Side channels and denial of service depend on the hardware, and are
welcome as reports, but may be recorded as limits rather than fixed.
