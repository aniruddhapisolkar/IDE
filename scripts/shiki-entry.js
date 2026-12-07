/* Shiki bundle for Lattice — vendored, self-contained, no runtime network access.
   Built by scripts/vendor_shiki.sh from the @shikijs packages; edit that script, not this file. */
import { createHighlighterCore } from '@shikijs/core';
import { createOnigurumaEngine } from '@shikijs/engine-oniguruma';
import getWasmInstance from '@shikijs/engine-oniguruma/wasm-inlined';
import bash from '@shikijs/langs/bash';
import c from '@shikijs/langs/c';
import cpp from '@shikijs/langs/cpp';
import csharp from '@shikijs/langs/csharp';
import css from '@shikijs/langs/css';
import diff from '@shikijs/langs/diff';
import dockerfile from '@shikijs/langs/dockerfile';
import go from '@shikijs/langs/go';
import html from '@shikijs/langs/html';
import ini from '@shikijs/langs/ini';
import java from '@shikijs/langs/java';
import javascript from '@shikijs/langs/javascript';
import json from '@shikijs/langs/json';
import jsonc from '@shikijs/langs/jsonc';
import jsx from '@shikijs/langs/jsx';
import kotlin from '@shikijs/langs/kotlin';
import less from '@shikijs/langs/less';
import lua from '@shikijs/langs/lua';
import markdown from '@shikijs/langs/markdown';
import php from '@shikijs/langs/php';
import python from '@shikijs/langs/python';
import ruby from '@shikijs/langs/ruby';
import rust from '@shikijs/langs/rust';
import scss from '@shikijs/langs/scss';
import sql from '@shikijs/langs/sql';
import swift from '@shikijs/langs/swift';
import toml from '@shikijs/langs/toml';
import tsx from '@shikijs/langs/tsx';
import typescript from '@shikijs/langs/typescript';
import xml from '@shikijs/langs/xml';
import yaml from '@shikijs/langs/yaml';
import githubDark from '@shikijs/themes/github-dark';
import githubLight from '@shikijs/themes/github-light';

window.shikiReady = (async () => {
  const highlighter = await createHighlighterCore({
    themes: [githubDark, githubLight],
    langs: [
      bash, c, cpp, csharp, css, diff, dockerfile, go, html, ini, java, javascript,
      json, jsonc, jsx, kotlin, less, lua, markdown, php, python, ruby, rust, scss,
      sql, swift, toml, tsx, typescript, xml, yaml
    ],
    engine: createOnigurumaEngine(getWasmInstance)
  });
  return {
    codeToHtml: (code, lang, dark) =>
      highlighter.codeToHtml(code, { lang, theme: dark ? 'github-dark' : 'github-light' })
  };
})();