# Notice

VDev, Copyright (C) 2026 Luiz Marin.

VDev is free software: you can redistribute it and/or modify it under the terms
of the GNU General Public License, version 3, as published by the Free Software
Foundation. It is distributed in the hope that it will be useful, but WITHOUT
ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
FOR A PARTICULAR PURPOSE. See [LICENSE](LICENSE) for details.

## Third-party material

| Material                                                                                                                                      | Source                                                                                                                       | License                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| V logo (`media/icon.png`, `media/activity.svg`)                                                                                               | [vlang/v-logo](https://github.com/vlang/v-logo)                                                                              | MIT, Copyright (c) 2019 Don Alfons Nisnoni                           |
| Veasel, the V mascot (`media/veasel.svg`, on the About page)                                                                                  | [vlang/v-mascot](https://github.com/vlang/v-mascot)                                                                          | CC BY-NC 4.0, the v-mascot authors; shown unchanged, animated by CSS |
| Syntax grammars (`syntaxes/v.tmLanguage.json`, `syntaxes/v.mod.tmLanguage.json`), snippets (`snippets/v.json`), `language-configuration.json` | [vlang/vscode-vlang](https://github.com/vlang/vscode-vlang) at commit `8cabe29^` (before it changed to GPL-2.0-only in #549) | MIT, Copyright (c) 2019 0x9ef and contributors; full text below      |
| Button icons (`media/icons/*.svg`)                                                                                                            | [Tabler Icons](https://github.com/tabler/tabler-icons), filled, by way of Kobi Dev's kit                                     | MIT, Copyright (c) 2020-2026 Paweł Kuna; full text below             |
| Syntax colors of the themes (`themes/vdev-dark.json`, `themes/vdev-light.json`: the `tokenColors` before the `V:` rules)                      | [primer/github-vscode-theme](https://github.com/primer/github-vscode-theme), by way of Kobi Dev's themes                     | MIT, Copyright (c) GitHub Inc.; full text below                      |

Ideas and code from Kobi Dev, another extension by the same author, are
adapted here: one terminal per panel button, the rules of the TODO
markers, the Doctor's "probe, never assume" approach, the vectorizer of
Image to SVG (`src/core/vectorize/`, `webview/vectorizer.ts`,
`media/vectorize.css`) and the workbench colors of the VDev themes.

VDev's own changes to the grammar: `i32`, `u8`, `isize` and `usize` highlight
as numeric types, and the 128-bit types V does not have are gone; compile-time
code, `@[attributes]`, `C.`/`JS.` and `#flag`/`#include` have scopes of their
own. The `V:` rules of the themes are VDev's.

### MIT license of the material from vlang/vscode-vlang

```text
MIT License

Copyright (c) 2019 0x9ef

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### MIT license of the material from primer/github-vscode-theme

```text
MIT License

Copyright (c) GitHub Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### MIT license of the material from tabler/tabler-icons

```text
MIT License

Copyright (c) 2020-2026 Paweł Kuna

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
