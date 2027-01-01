# Licences that the packages do not bring

`infra/third-party-notices.mjs` writes `THIRD-PARTY-NOTICES.txt`, the licences of the packages, the font, the image libraries, the list of cities, age and Node.js that Reimbear ships. The system packages of the image are not in it, and its introduction says where to find their licences. It takes each text from the package itself. The texts of this folder are for what has none in its package. They are copies: do not edit them, but for the notices in `data`.

| Folder | What it holds | Where it comes from |
|---|---|---|
| `npm/<name>/` | The licence of a package that is published without it | Its repository, at the version that we use. For `pg-types` and `pgpass`, their `README.md`. For `abstract-logging`, the address that its `Readme.md` gives |
| `age-<version>/` | The licences of age, of the modules compiled into it, and of Go (`go/`) | The source archive of age, and the image of Go that builds it. The build of our image fails when they differ from these |
| `node-<version>/` | The licence of Node.js, with those of what is compiled into it. The image of Node.js does not bring it | The repository of Node.js, at the tag of the version |
| `data/<name>/` | Data of others in our own packages: its licence, and a `NOTICE.txt` of ours that names who made it and what was changed, as the licence asks | The page of the licence. For `GeoNames`, <https://creativecommons.org/licenses/by/4.0/legalcode.txt> |
| `libvips/<library>/` | The licence of each library in the packages `@img/sharp-libvips-*`, and its patent licence if it has one | The source of the library, at the version that `versions.json` of the package names |
| `libvips/LGPL-3.0.txt`, `libvips/GPL-3.0.txt` | The licences of the libraries that the `README.md` of these packages puts under the LGPL | <https://www.gnu.org/licenses/> |

## When the build stops

- **`No licence text for:` a package.** Put its licence in `npm/<name>/LICENSE`, from its repository, at the version that is installed.
- **`No licence text for:` a library of `@img/sharp-libvips-*`.** An upgrade of sharp brought a new library. Put its licence in `libvips/<library>/`.
- **The licences of age differ.** After an upgrade of age or of Go, rename the folder to the new version, and copy the texts again from the source archive and from `/usr/local/go/LICENSE` in the image of Go.

After an upgrade of Node.js, rename its folder to the new version, and copy the text again: a test fails until the version is that of the Dockerfile.

After an upgrade of sharp, compare the licences of the libraries with these: a new version can change the text of its own.
