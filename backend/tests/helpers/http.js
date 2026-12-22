const express = require('express');
const http = require('node:http');

/**
 * Levanta una app Express mínima con un router montado para pruebas HTTP.
 */
async function startTestServer(mountPath, router) {
  const app = express();
  app.use(express.json());
  app.use(mountPath, router);
  app.use((err, req, res, next) => {
    res.status(err.status || 500).json({
      message: err.message || 'Error interno',
      code: err.code,
    });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function apiRequest(baseUrl, method, path, { token, companyId, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (companyId) headers['X-Company-Id'] = String(companyId);

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const contentType = response.headers.get('content-type') || '';
  let data;
  if (contentType.includes('application/json')) {
    data = await response.json();
  } else if (contentType.includes('application/pdf') || contentType.includes('application/xml')) {
    data = Buffer.from(await response.arrayBuffer());
  } else {
    data = Buffer.from(await response.arrayBuffer());
  }

  return { status: response.status, body: data, headers: response.headers };
}

module.exports = { startTestServer, apiRequest };
