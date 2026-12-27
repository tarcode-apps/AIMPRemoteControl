# Matrix of players

Every version of AIMP the plugin supports, 5.00 and later, side by side as portable players, to run the API tests of the
plugin ([tests-api](../tests-api/README.md)) against and to try the plugin on. Windows only. Git ignores all of it
except the scripts:

```
tests-matrix/
  download.ps1     gets the installers from the site of AIMP into installers/
  prepare.ps1      makes a player in players/ of every installer that has none
  test.ps1         runs the API tests against the players
  clean.ps1        deletes the players, their results and their rules in the firewall
  installers/      aimp_5.40.2732_w64.exe, …; put others here by hand as well
  players/         aimp_5.40.2732_w64/, …, each named after its installer
  results/         the results of the last run of the tests, a folder for each player
```

## Adding a player

```powershell
.\plugin\tests-matrix\download.ps1     # or put an installer into installers\ by hand
.\plugin\tests-matrix\prepare.ps1      # as an administrator
```

`download.ps1` takes the old versions, the current one and the test one, x64 and x86, and skips what is already there;
`-List` only shows them. It checks the signature of the author of AIMP and not the sums of the site, one of which (that
of 5.00.2344) is of another file.

`prepare.ps1` changes only what is not right yet, tells every change and starts no player, so run it again after every
new installer. It needs an administrator only when there is a player to unpack or to let through the firewall: the
installers ask for these rights even for a portable player. Your own AIMP must be closed only while it unpacks, a player
of the matrix always. To make a player anew, delete it with `clean.ps1` and run the script again.

What it sees to, besides unpacking:

- **The profile beside the player.** `UserMode=0` in `AIMP.ini`; without it the player would work with your own profile.
- **No check for updates.** AIMP has no switch for it, so `[Updater]` in `Profile\AIMP.ini` has a check in the past
  (`LastCheck`) and a hundred years until the next one (`CheckDelay`). A date in the future does not do: the player
  checks at once.
- **No window of the first start.** That window is the settings of the skin; AIMP keeps whether it is shown not in
  `AIMP.ini` but in `Profile\Skins\Default.ini`, `Visible` in `[SkinSettingsWindow]`. The file is taken only with the id
  of the built-in skin, which the script knows for the versions there are. Should a new version show the window, close
  it, close the player and put the `ID` it wrote there into `Get-BuiltInSkinId`.
- **The plugin.** `Plugins\aimp_remote_control` is a link to `plugin\dist\windows-x64` or `-x86`, whichever the player
  is built for, so a player has the last build at once.
- **The firewall.** Two rules of the group `AIMP Tests Matrix`: allowed in a private network, blocked in a public one,
  as Windows offers by itself. Other rules for the same player are removed, since a question of Windows left without an
  answer makes one that blocks. `clean.ps1` takes them away.

A player of the matrix started by hand has a profile of its own, in which the plugin lets devices in only with approval,
as in any new profile.

## Deleting players

```powershell
.\plugin\tests-matrix\clean.ps1 -WhatIf                              # only tells what would be deleted
.\plugin\tests-matrix\clean.ps1                                      # every player; as an administrator
.\plugin\tests-matrix\clean.ps1 -Name aimp_6.00.3103* -Installers    # these and their installers
```

Delete a player with the script and not by hand: its folder has a link to the built plugin, and some tools go through
the link and delete the plugin too. The installers stay unless `-Installers` is given.

## Running the tests

```powershell
.\plugin\tests-matrix\test.ps1                                      # every player
.\plugin\tests-matrix\test.ps1 -Player aimp_5.00.*, aimp_6.*
.\plugin\tests-matrix\test.ps1 -Player *_w64 -Spec specs/playlists -Grep 'offset'
```

The players are tested one after another, as AIMP runs one instance only; close your own first. Build the plugin before
(`plugin\build-windows.ps1`, both architectures) and install the packages of the tests once (`npm ci` in
`plugin\tests-api\`). The tests copy the player and give it a clean profile, so the matrix stays as it is. The run ends
with a table of the players and exits with 1 when a test failed. The tests themselves are described in
[tests-api](../tests-api/README.md).
