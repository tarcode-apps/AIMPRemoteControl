# Security policy

## Supported versions

Fixes come with new releases, of the plugin and of the Android app alike: only the latest release of each is supported.

## Reporting a vulnerability

Report it privately through [GitHub's form](https://github.com/tarcode-apps/AIMPRemoteControl/security/advisories/new),
not in a public issue. English and Russian are fine. Tell:

- the versions of the plugin, of AIMP and of the system, and of the Android app if it is involved;
- the access mode, with approval or open;
- the steps to repeat it and what an attacker gains.

Please keep it private until a release with the fix is out.

## What is known

These follow from the design, described in the [README](README.md#security), and are not vulnerabilities by themselves:

- the traffic is plain HTTP, so whoever listens to the network can read it;
- in the open access mode every device of the network controls the player, with the default permissions;
- the files of the web client are served to anyone who can reach the port.

A way to use the API without approval in the approval mode, to do more than a device's permissions allow, or to read or
delete files past them is a vulnerability.
