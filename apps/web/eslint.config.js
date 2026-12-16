import js from '@eslint/js'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// Reglas anti-XSS y de almacenamiento de apps/web/AGENTS.md y ADR 0001. Fallan CI.
const HTML_SINKS = '/^(innerHTML|outerHTML)$/'
const antiXss = [
  {
    selector: `AssignmentExpression[left.property.name=${HTML_SINKS}]`,
    message: 'Prohibido asignar innerHTML/outerHTML: los datos de usuario se renderizan siempre como texto (RNF-05).',
  },
  {
    selector: `AssignmentExpression[left.property.value=${HTML_SINKS}]`,
    message: 'Prohibido asignar innerHTML/outerHTML: los datos de usuario se renderizan siempre como texto (RNF-05).',
  },
  {
    selector: 'CallExpression[callee.property.name=/^(insertAdjacentHTML|write|writeln)$/]',
    message: 'Prohibido insertar HTML con insertAdjacentHTML o document.write (RNF-05).',
  },
  {
    selector: "CallExpression[callee.name='eval'], CallExpression[callee.property.name='eval']",
    message: 'Prohibido eval (CSP sin unsafe-eval, RNF-05).',
  },
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: 'Prohibido dangerouslySetInnerHTML (RNF-05).',
  },
]

const STORAGE_NAMES = ['localStorage', 'sessionStorage', 'indexedDB']
const storageMessage =
  'El JWT nunca se persiste en el navegador (ADR 0001). Solo src/security/browser-storage.ts toca el almacenamiento, con claves permitidas.'

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'src/api/schema.d.ts', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2023, globals: { ...globals.browser } },
    plugins: { react, 'react-hooks': reactHooks },
    settings: { react: { version: 'detect' } },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs['jsx-runtime'].rules,
      ...reactHooks.configs.recommended.rules,
      'react/no-danger': 'error',
      'react/jsx-no-script-url': 'error',
      'react/jsx-no-target-blank': 'error',
      'no-restricted-syntax': ['error', ...antiXss],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      'no-restricted-globals': ['error', ...STORAGE_NAMES.map((name) => ({ name, message: storageMessage }))],
      'no-restricted-properties': [
        'error',
        ...['window', 'globalThis', 'self'].flatMap((object) =>
          STORAGE_NAMES.map((property) => ({ object, property, message: storageMessage })),
        ),
        { object: 'document', property: 'cookie', message: 'Sin cookies (ADR 0001): la sesión es un JWT en memoria.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@libs/*'], message: 'Importa solo desde el barrel: `@libs`.' },
            {
              group: ['**/libs/*', '**/libs/**'],
              message: 'Importa los componentes de libs solo como `@libs`, nunca por ruta.',
            },
          ],
        },
      ],
    },
  },
  {
    // Dentro de libs los componentes se importan entre sí por ruta relativa.
    files: ['src/libs/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { patterns: [{ group: ['@libs', '@libs/*'], message: 'libs no se importa a sí misma por el alias.' }] }] },
  },
  {
    // Único módulo con acceso al almacenamiento (claves permitidas y rechazo de JWT).
    files: ['src/security/browser-storage.ts'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off' },
  },
  {
    // Los tests inspeccionan el almacenamiento para probar que no contiene el JWT.
    files: ['**/*.test.{ts,tsx}', 'src/test/**/*.{ts,tsx}'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off' },
  },
  {
    files: ['scripts/**/*.mjs', 'eslint.config.js', 'vite.config.ts'],
    languageOptions: { globals: { ...globals.node } },
  },
)
