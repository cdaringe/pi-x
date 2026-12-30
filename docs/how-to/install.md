# Install pi-x and select extensions

With [Pi](https://pi.dev/) installed, run this in your shell:

```sh
pi install git:github.com/cdaringe/pi-x
pi config
```

Select the extensions and skills you want from `pi-x`. For Research Ledger, enable both the extension and the skill. You do not need Task to use Research Ledger. Disable Bash Stall Guard if you do not have a Linux systemd user manager or want to keep another extension’s Bash override.

Start Pi in your project, or run `/reload` in an open session. To try Research Ledger, follow [your first investigation](../../extensions/research-ledger/docs/tutorial.md).
