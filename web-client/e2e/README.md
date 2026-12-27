# End-to-end tests

[Playwright](https://playwright.dev) tests of the web client in a browser, against a real AIMP with the plugin. The API
itself is tested by the plugin, in [plugin/tests-api](../../plugin/tests-api/README.md); these tests take its player and
its fixtures.

## Running

From `web-client/`:

```
npm run e2e                                    # everything, at three screen sizes
npm run e2e -- --project=ui-mobile             # one size
npm run e2e -- --project=ui-mobile ui/queue    # one file
npm run e2e:report                             # the HTML report of the last run
npm run e2e:check                              # the types, which Playwright does not look at
```

A run needs:

- The client built (`npm run build`); the plugin serves it from `out/`.
- Google Chrome installed: the tests drive it and download no browser.
- What the tests of the plugin need: Windows with AIMP, the plugin built, Node 24 or newer and **your own AIMP closed**.

The player is the one the tests of the plugin make for a run; their
[README](../../plugin/tests-api/README.md#the-player-of-a-run) tells how. It, the generated tracks and the uploads are
in `plugin/tests-api/runtime/`; the traces, screenshots and the report of these tests are in `e2e/runtime/`. Git ignores
both.

With `E2E_PLAYER_URL` the tests use a player that runs already, as the tests of the plugin do. `E2E_CLIENT_URL` points
them at another client, such as the dev server on `http://localhost:3334`.

## Layout

```
e2e/
  playwright.config.ts   projects: ui-mobile (400×800), ui-desktop (1400×900), ui-desktop-wide (1920×1080)
  global-setup.ts        starts the player with the built client; global-teardown.ts closes it
  tsconfig.json          @plugin-tests/… for plugin/tests-api: its fixtures and its lib/
  ui/fixtures.ts         the page objects every test starts from, app and player, over the fixtures of the plugin's tests
  ui/strings.ts          the client's texts by their en.json keys
  ui/pages/*.ts          page objects: locators and actions of one screen
  ui/*.spec.ts           scenarios in the client
```

## Conventions

Those of the [tests of the plugin](../../plugin/tests-api/README.md#conventions), and:

- **Controls by role and name**, as a user or a screen reader finds them: buttons, menu items, fields, sliders, dialogs
  (`getByRole('slider', { name: t('effects.preamp') })`). A control that loses its name fails the test, which is the
  point.
- **Containers by `data-testid`**: what has no accessible name of its own — a list's rows (`item-row`, `group-row`), the
  toolbar, the drawer, the subtitle, the parts of the player. Never by tag, position or CSS module class (`footer`,
  `h1 + p`, XPath): those break when the markup is rearranged. A new test id goes into the component, kebab-case, named
  for what the element is.
- **Texts from `en.json`**, through `t(key, values)` in `ui/strings.ts`, never as literals: a reworded label then needs
  no change here. `textPattern(key)` matches a text whatever its placeholders hold. Literals are for test data only:
  track titles, playlist names, AIMP's own preset names.
- **Two sides of every action.** A UI test checks what the screen shows and what the player reports
  (`expect.poll(() => api.effects())`).
- **Behaviour, not pixels.** No screenshot comparison and no checks of sizes or distances: the design changes, the
  behaviour stays.
- **One gesture per pointer.** On `ui-mobile` the page objects tap (a tap plays a track); elsewhere they click and
  double-click, as a mouse does.
- **Sizes decide the layout**, not the project name: `app.drawerDocked` and `app.playerDocked` follow the client's
  breakpoints, and a test that has no meaning at a size says so with `test.skip`.
- The client is tested in English (`language` in localStorage, set by the `page` fixture).
- A UI test whose client request the player refused gets the request and the answer attached to its report as
  `client-api-errors`: such a refusal often leaves no trace on the screen.
- The timer tests never start a computer action (shutdown, restart, log off).
