'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseYaml, stringifyYaml } = require('./yaml-io');
const { slugify } = require('./hash');
const { atomicWriteText, toPosix } = require('./model');

function devicesFilePath(root) {
  return path.join(root, 'factory', 'schema', 'devices.yaml');
}

function loadDevicesConfig(root) {
  const fp = devicesFilePath(root);
  if (!fs.existsSync(fp)) return { devices: [] };
  const parsed = parseYaml(fs.readFileSync(fp, 'utf8'));
  return {
    devices: Array.isArray(parsed && parsed.devices) ? parsed.devices : []
  };
}

function saveDevicesConfig(root, cfg) {
  const clean = {
    devices: (cfg.devices || []).map((d) => {
      const out = {
        id: slugify(d.id),
        match: d.match || {},
        projects_root: toPosix(d.projects_root || 'projects')
      };
      if (d.overrides && Object.keys(d.overrides).length) {
        const cleanOv = {};
        for (const [k, v] of Object.entries(d.overrides)) cleanOv[k] = toPosix(v);
        out.overrides = cleanOv;
      }
      if (Array.isArray(d.sparse_exclude) && d.sparse_exclude.length) {
        out.sparse_exclude = d.sparse_exclude;
      }
      return out;
    })
  };
  atomicWriteText(devicesFilePath(root), stringifyYaml(clean) + '\n');
  return clean;
}

function detectCurrentDevice(root) {
  const cfg = loadDevicesConfig(root);
  const envId = process.env.BREPO_DEVICE ? slugify(process.env.BREPO_DEVICE) : null;
  const host = os.hostname();

  if (envId) {
    const found = cfg.devices.find((d) => slugify(d.id) === envId);
    if (found) return { ...found, matchedBy: 'env', hostname: host };
    return {
      id: envId,
      match: { hostname: host },
      projects_root: toPosix(path.join(root, 'projects')),
      overrides: {},
      matchedBy: 'env-fallback',
      hostname: host
    };
  }

  const byHost = cfg.devices.find(
    (d) => d.match && d.match.hostname && String(d.match.hostname).toLowerCase() === host.toLowerCase()
  );
  if (byHost) return { ...byHost, matchedBy: 'hostname', hostname: host };

  return {
    id: slugify(host || 'default-device'),
    match: { hostname: host },
    projects_root: toPosix(path.join(root, 'projects')),
    overrides: {},
    matchedBy: 'default',
    hostname: host
  };
}

function addOrUpdateDevice(root, opts = {}) {
  const cfg = loadDevicesConfig(root);
  const id = slugify(opts.id || os.hostname());
  const hostname = opts.hostname || os.hostname();
  const projectsRoot = toPosix(opts.projectsRoot || path.join(root, 'projects'));

  const idx = cfg.devices.findIndex((d) => slugify(d.id) === id);
  const entry = {
    id,
    match: { hostname },
    projects_root: projectsRoot,
    overrides: idx >= 0 && cfg.devices[idx].overrides ? { ...cfg.devices[idx].overrides } : {}
  };
  if (opts.sparseExclude && opts.sparseExclude.length) {
    entry.sparse_exclude = opts.sparseExclude;
  } else if (idx >= 0 && cfg.devices[idx].sparse_exclude) {
    entry.sparse_exclude = cfg.devices[idx].sparse_exclude;
  }

  if (idx >= 0) cfg.devices[idx] = entry;
  else cfg.devices.push(entry);

  saveDevicesConfig(root, cfg);
  return entry;
}

function setDeviceProjectOverride(root, slug, absOrRelPath) {
  const dev = detectCurrentDevice(root);
  const cfg = loadDevicesConfig(root);
  let idx = cfg.devices.findIndex((d) => slugify(d.id) === dev.id);
  if (idx === -1) {
    cfg.devices.push({
      id: dev.id,
      match: { hostname: dev.hostname },
      projects_root: dev.projects_root,
      overrides: {}
    });
    idx = cfg.devices.length - 1;
  }
  cfg.devices[idx].overrides = cfg.devices[idx].overrides || {};
  cfg.devices[idx].overrides[slugify(slug)] = toPosix(absOrRelPath);
  saveDevicesConfig(root, cfg);
  return cfg.devices[idx];
}

function resolveProjectFolder(root, projectMeta, device) {
  const dev = device || detectCurrentDevice(root);
  const slug = slugify(projectMeta.slug || '');
  if (dev.overrides && dev.overrides[slug]) {
    const ov = dev.overrides[slug];
    return path.isAbsolute(ov) ? ov : path.resolve(root, ov);
  }
  const folderName = projectMeta.folder;
  if (!folderName) return null;
  if (path.isAbsolute(folderName)) return folderName;
  const rootBase = path.isAbsolute(dev.projects_root)
    ? dev.projects_root
    : path.resolve(root, dev.projects_root || 'projects');
  return path.join(rootBase, folderName);
}

module.exports = {
  loadDevicesConfig,
  saveDevicesConfig,
  detectCurrentDevice,
  addOrUpdateDevice,
  setDeviceProjectOverride,
  resolveProjectFolder
};
