import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'data/**/*', 'storage_private/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
