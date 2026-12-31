module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'Disallow circular dependencies',
      severity: 'error',
      from: {},
      to: { circular: true }
    },
    {
      name: 'no-cross-layer',
      comment: 'Disallow imports that cross defined layer boundaries',
      severity: 'error',
      from: { pathNot: '^src/(core|shared|utils|[a-z]+)' },
      to: { path: '^src/(core|shared|utils|[a-z]+)' }
    }
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // tsConfig removed as project not TS
  }
};
