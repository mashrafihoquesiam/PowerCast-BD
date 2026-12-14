// Runtime validation coverage for loading the API-backed workspace.
// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';

const dataset = {
  id: 'runtime-smoke-dataset',
  name: 'Runtime smoke dataset',
  rows: 96,
  columns: ['datetime', 'demand'],
  start: '2025-01-01T00:00:00',
  end: '2025-01-04T23:00:00',
  demand_unit: 'MW'
};

const summary = {
  rows: 96,
  start: dataset.start,
  end: dataset.end,
  mean_demand: 100,
  max_demand: 120,
  min_demand: 80,
  std_demand: 10,
  outliers: 0,
  step_label: '1 hour',
  step_seconds: 3600,
  horizon_label: '24 hours',
  max_forecast_steps: 24,
  prophet_max_forecast_steps: 24,
  demand_unit: 'MW',
  available_features: [],
  correlations: {},
  hourly: []
};

function apiResponse(payload) {
  return { ok: true, json: async () => payload };
}

describe('PowerCast workspace startup', () => {
  let container;
  let root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    globalThis.fetch = vi.fn(async input => {
      const { pathname } = new URL(input);
      if (pathname.endsWith('/datasets')) return apiResponse([dataset]);
      if (pathname.endsWith('/runs')) return apiResponse([]);
      if (pathname.endsWith('/health')) return apiResponse({ database: 'connected' });
      if (pathname.endsWith('/preview')) {
        return apiResponse({
          columns: ['datetime', 'demand'],
          rows: [{ datetime: dataset.start, demand: 100 }],
          total_rows: dataset.rows,
          outliers: 0,
          start: dataset.start,
          end: dataset.end
        });
      }
      if (pathname.endsWith('/summary')) return apiResponse(summary);
      throw new Error(`Unexpected API request: ${pathname}`);
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete globalThis.ResizeObserver;
    vi.restoreAllMocks();
  });

  it('loads the selected dataset and database status from the API', async () => {
    await act(async () => root.render(<App />));
    await vi.waitFor(() => {
      expect(container.textContent).toContain(dataset.name);
      expect(container.textContent).toContain('All systems operational');
    });

    expect(container.textContent).toContain('96');
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://localhost:8000/api/datasets/runtime-smoke-dataset/preview',
      {}
    );
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://localhost:8000/api/datasets/runtime-smoke-dataset/summary',
      {}
    );
  });
});
