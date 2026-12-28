# SFTP: split a pasted address into host, port and user

Date: 2026-12-28. Area: SFTP (`src/sftp/`). Mockup: `2026-12-28-sftp-address-split-mockup.html`.

## Why

Users type `sftp://host` into Host. The form saved that text as the host, and the helper hook
then looked the whole string up in DNS, which fails with a name-resolution error that does not
say what is wrong. Users also paste `user@host:port`, which fails the same way.

## Design

- `parseAddress` in `servers.ts` (pure) reads the Host text. It splits only when the text is
  clearly an address: an `sftp://` or `ssh://` scheme, a `user@`, or a trailing `:port`. A plain
  host, and a bare IPv6 address, are left alone.
- The form splits on paste into Host, and when the user leaves Host. Typing never changes a
  field. Submitting with an unsplit address splits it instead of saving.
- Host, port and user each go to their own field, and the filled fields flash once in the info
  tint. An info notice under the Host row lists what moved.
- The pasted address wins over a value already typed; the notice names the value it replaced.
  There is no Undo: every field stays editable.
- A password in the address (`user:pw@`) moves to the Password field and switches the sign-in
  method to Password. The notice masks it.
- A path is not saved, and the notice says so.
- Another scheme (`ftp://`, `https://`) and a port that is not 1 to 65535 are refused with an
  error notice, and Save stays off.
- The footer shows "Saved as `user@host:port`", in the server list's format (`addressOf`).

## Approaches

Stripping only `sftp://` (the first fix) left `user@` and `:port` broken. Refusing the address
with a message was rejected by the owner in favour of splitting it and saying so.
