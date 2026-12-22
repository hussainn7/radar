# Logos

`build.mjs` writes `src/assets/logos.json`: small pictures of the brands in
`logos.tsv`, and which company or command-line program each belongs to. The app
never downloads a logo. Apps do not need one here, since macOS hands out their
own icons.

The shapes come from [Simple Icons](https://simpleicons.org) (CC0 1.0). Some
brands are only in older releases, so the second column of the table can name
one. To build again:

```sh
mkdir -p /tmp/logos && cd /tmp/logos
for release in 16.41.0 11.0.0 9.0.0; do
  npm pack "simple-icons@$release"
  mkdir "simple-icons-$release"
  tar -xzf "simple-icons-$release.tgz" -C "simple-icons-$release"
done
cd - && node tools/logos/build.mjs /tmp/logos
```

With a list of company names, one per line, as a second argument it reports
names in the table that are not in the list.

Logos are trademarks of their owners. Radar shows them only to say whose network
an address belongs to or which program is running, always next to the name.
Taking one out means deleting its line and building again.
