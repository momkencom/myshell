# MyShell MCP Toolkit — Discovered Built-in Catalog

Generated from the runtime tool definitions; this is the actual built-in toolkit catalog, not the full target catalog.

Total built-in tools: 62

## util_hash_digest

Compute a cryptographic hash (sha256, sha384, sha512, sha1, md5) or HMAC digest for text input.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "text"
  ],
  "properties": {
    "text": {
      "type": "string",
      "maxLength": 131072
    },
    "algorithm": {
      "type": "string",
      "enum": [
        "sha256",
        "sha384",
        "sha512",
        "sha1",
        "md5"
      ],
      "description": "Defaults to sha256"
    },
    "hmacKey": {
      "type": "string",
      "maxLength": 4096,
      "description": "Optional HMAC secret key; computes HMAC when provided"
    },
    "encoding": {
      "type": "string",
      "enum": [
        "hex",
        "base64",
        "base64url"
      ],
      "description": "Defaults to hex"
    }
  }
}
```

## util_uuid_generate

Generate cryptographically random UUID v4 values or URL-safe random tokens.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "mode": {
      "type": "string",
      "enum": [
        "uuid",
        "token",
        "hex"
      ],
      "description": "Defaults to uuid"
    },
    "count": {
      "type": "integer",
      "minimum": 1,
      "maximum": 20,
      "description": "Defaults to 1"
    },
    "bytes": {
      "type": "integer",
      "minimum": 16,
      "maximum": 64,
      "description": "Byte length for token/hex mode (defaults to 32)"
    }
  }
}
```

## util_base64

Encode or decode UTF-8 text using standard Base64 or URL-safe Base64URL.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "action",
    "input"
  ],
  "properties": {
    "action": {
      "type": "string",
      "enum": [
        "encode",
        "decode"
      ]
    },
    "input": {
      "type": "string",
      "maxLength": 131072
    },
    "urlSafe": {
      "type": "boolean",
      "description": "Use base64url instead of standard base64"
    }
  }
}
```

## util_jwt_decode

Decode a JWT header and payload claims without verifying its cryptographic signature, reporting expiry status.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "token"
  ],
  "properties": {
    "token": {
      "type": "string",
      "maxLength": 16384
    }
  }
}
```

## util_secret_scan

Scan text, configs, or diffs for leaked tokens, private keys, and credential assignments (returns redacted summary only).

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "text"
  ],
  "properties": {
    "text": {
      "type": "string",
      "maxLength": 131072
    }
  }
}
```

## util_password_entropy

Estimate entropy bits, character classes, and strength grade of a password or key without echoing the raw value.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "value"
  ],
  "properties": {
    "value": {
      "type": "string",
      "maxLength": 512
    }
  }
}
```

## data_json_query

Validate, pretty-print, summarize top-level keys, or query a nested dot/bracket path (e.g. items[0].name) inside a JSON string.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "json"
  ],
  "properties": {
    "json": {
      "type": "string",
      "maxLength": 131072
    },
    "path": {
      "type": "string",
      "maxLength": 256,
      "description": "Optional dot/index path such as data.items[0].id"
    },
    "pretty": {
      "type": "boolean",
      "description": "Format output with 2-space indentation (defaults to true)"
    }
  }
}
```

## data_text_diff

Produce a unified line-by-line diff between two text snippets with added and removed counts.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "before",
    "after"
  ],
  "properties": {
    "before": {
      "type": "string",
      "maxLength": 131072
    },
    "after": {
      "type": "string",
      "maxLength": 131072
    },
    "labelBefore": {
      "type": "string",
      "maxLength": 80
    },
    "labelAfter": {
      "type": "string",
      "maxLength": 80
    }
  }
}
```

## data_regex_test

Safely test a regular expression against sample text (with length caps and nested-quantifier guard) and list match indices and capture groups.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "pattern",
    "text"
  ],
  "properties": {
    "pattern": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "flags": {
      "type": "string",
      "maxLength": 8,
      "description": "Allowed flags: g, i, m, s, u"
    },
    "text": {
      "type": "string",
      "maxLength": 32768
    },
    "maxMatches": {
      "type": "integer",
      "minimum": 1,
      "maximum": 100
    }
  }
}
```

## data_url_parse

Parse a URL into components (protocol, host, port, pathname, query params, hash) and classify whether its host is public or private/loopback/metadata.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "url"
  ],
  "properties": {
    "url": {
      "type": "string",
      "maxLength": 4096
    }
  }
}
```

## ops_cron_explain

Parse a 5-field cron expression (minute hour day-of-month month day-of-week) and compute the next 1-10 UTC run timestamps.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "expression"
  ],
  "properties": {
    "expression": {
      "type": "string",
      "minLength": 5,
      "maxLength": 100
    },
    "count": {
      "type": "integer",
      "minimum": 1,
      "maximum": 10,
      "description": "Defaults to 5"
    }
  }
}
```

## ops_time_convert

Convert between ISO 8601, Unix seconds, Unix milliseconds, and a named IANA timezone (or return current UTC time).

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "input": {
      "type": "string",
      "maxLength": 80,
      "description": "ISO timestamp or Unix epoch integer (defaults to current time)"
    },
    "timezone": {
      "type": "string",
      "maxLength": 64,
      "description": "IANA timezone name such as UTC, Asia/Riyadh, America/New_York"
    }
  }
}
```

## net_dns_lookup

Resolve DNS records (A, AAAA, MX, TXT, CNAME, NS) for a public domain name. Rejects internal/private hostnames.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "hostname"
  ],
  "properties": {
    "hostname": {
      "type": "string",
      "minLength": 1,
      "maxLength": 253
    },
    "recordType": {
      "type": "string",
      "enum": [
        "A",
        "AAAA",
        "MX",
        "TXT",
        "CNAME",
        "NS"
      ],
      "description": "Defaults to A"
    }
  }
}
```

## net_tls_inspect

Inspect the TLS certificate, issuer, SANs, protocol version, and days remaining for a public HTTPS hostname.

- Required scopes: toolkit:read
- Risk: read
- Tool group: toolkit

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "hostname"
  ],
  "properties": {
    "hostname": {
      "type": "string",
      "minLength": 1,
      "maxLength": 253
    },
    "port": {
      "type": "integer",
      "minimum": 1,
      "maximum": 65535,
      "description": "Defaults to 443"
    }
  }
}
```

## backup_database_create

Trigger an immediate encrypted database or directory backup on a connected MyShell device via the authenticated control plane.

- Required scopes: backups:control, backups:read
- Risk: write
- Tool group: backups

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "engine": {
      "type": "string",
      "enum": [
        "filesystem",
        "sqlite",
        "postgres",
        "mysql"
      ],
      "description": "Backup engine (defaults to sqlite)"
    },
    "connectionId": {
      "type": "string",
      "maxLength": 128
    },
    "targetPath": {
      "type": "string",
      "maxLength": 300
    },
    "encryptionRef": {
      "type": "string",
      "maxLength": 160
    },
    "retentionCount": {
      "type": "integer",
      "minimum": 1,
      "maximum": 90
    }
  }
}
```

## backup_job_schedule

Draft an automated encrypted backup job paused in awaiting_confirmation state until the workspace owner confirms it.

- Required scopes: backups:control, backups:read
- Risk: write
- Tool group: backups

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "name"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 120
    },
    "engine": {
      "type": "string",
      "enum": [
        "filesystem",
        "sqlite",
        "postgres",
        "mysql"
      ]
    },
    "connectionId": {
      "type": "string",
      "maxLength": 128
    },
    "targetPath": {
      "type": "string",
      "maxLength": 300
    },
    "scheduleExpression": {
      "type": "string",
      "maxLength": 64
    },
    "encryptionRef": {
      "type": "string",
      "maxLength": 160
    },
    "retentionCount": {
      "type": "integer",
      "minimum": 1,
      "maximum": 90
    }
  }
}
```

## tunnel_forward_open

Open a loopback-only (127.0.0.1) ephemeral port forward on a connected MyShell device with automatic TTL expiry.

- Required scopes: tunnels:control
- Risk: write
- Tool group: tunnels

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "remotePort"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "localPort": {
      "type": "integer",
      "minimum": 0,
      "maximum": 65535,
      "description": "0 for OS ephemeral port or 1024..65535"
    },
    "remotePort": {
      "type": "integer",
      "minimum": 1024,
      "maximum": 65535
    },
    "ttlMinutes": {
      "type": "integer",
      "minimum": 1,
      "maximum": 240
    }
  }
}
```

## tunnel_forward_close

Close an active ephemeral loopback port forward on a connected MyShell device and release its local port.

- Required scopes: tunnels:control
- Risk: write
- Tool group: tunnels

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "tunnelId"
  ],
  "properties": {
    "tunnelId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## command_exec

Execute a CLI command on an enrolled MyShell device over its live WebSocket tunnel with optional cwd confinement.

- Required scopes: commands:exec
- Risk: write
- Tool group: terminal

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "command"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "command": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4096
    },
    "cwd": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    }
  }
}
```

## command_exec_many

Broadcast one CLI command across up to 10 enrolled MyShell devices with per-device policy and optional cwd checks.

- Required scopes: commands:exec
- Risk: destructive
- Tool group: terminal

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceIds",
    "command"
  ],
  "properties": {
    "deviceIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 128
      },
      "minItems": 1,
      "maxItems": 10
    },
    "command": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4096
    },
    "cwd": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    }
  }
}
```

## cli_exec

Alias for command_exec: run a full-access or allowlist-gated CLI command on a connected MyShell device.

- Required scopes: commands:exec
- Risk: write
- Tool group: terminal

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "command"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "command": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4096
    },
    "cwd": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    }
  }
}
```

## device_list

List enrolled MyShell devices, live tunnel status, and non-secret metadata.

- Required scopes: devices:read
- Risk: read
- Tool group: devices

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {}
}
```

## device_metrics

Read live CPU, RAM, disk, and uptime telemetry for one MyShell device.

- Required scopes: metrics:read
- Risk: read
- Tool group: monitoring

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## files_list

List files and directories inside a device's allowedPaths.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "path"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    }
  }
}
```

## files_read

Read a UTF-8 file inside a device's allowedPaths with automatic secret redaction.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "path"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    }
  }
}
```

## files_write

Write UTF-8 content to a file inside a device's allowedPaths.

- Required scopes: files:write
- Risk: write
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "path",
    "content"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "content": {
      "type": "string"
    }
  }
}
```

## files_edit

Apply a unique exact text replacement inside a confined file on a device.

- Required scopes: files:write
- Risk: write
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "path",
    "oldText",
    "newText"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "oldText": {
      "type": "string",
      "minLength": 1
    },
    "newText": {
      "type": "string"
    }
  }
}
```

## files_delete

Delete a confined file or empty directory on a device.

- Required scopes: files:write
- Risk: destructive
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "path"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    }
  }
}
```

## session_open

Open a persistent policy-checked CLI shell session on a device.

- Required scopes: sessions:control
- Risk: write
- Tool group: sessions

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "program": {
      "type": "string",
      "maxLength": 48
    },
    "label": {
      "type": "string",
      "maxLength": 100
    }
  }
}
```

## session_exec

Execute a command inside an open persistent CLI session.

- Required scopes: sessions:control
- Risk: write
- Tool group: sessions

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "sessionId"
  ],
  "properties": {
    "sessionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "command": {
      "type": "string",
      "maxLength": 4096
    },
    "input": {
      "type": "string",
      "maxLength": 4096
    }
  }
}
```

## session_close

Close an active persistent CLI session cleanly.

- Required scopes: sessions:control
- Risk: write
- Tool group: sessions

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "sessionId"
  ],
  "properties": {
    "sessionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## job_start

Start an asynchronous background CLI command job on a connected device.

- Required scopes: jobs:control
- Risk: write
- Tool group: jobs

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "deviceId",
    "command"
  ],
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "command": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4096
    },
    "cwd": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "summary": {
      "type": "string",
      "maxLength": 280
    }
  }
}
```

## job_list

List background jobs in the workspace with status and actor attribution.

- Required scopes: jobs:read
- Risk: read
- Tool group: jobs

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "deviceId": {
      "type": "string",
      "maxLength": 128
    },
    "status": {
      "type": "string",
      "enum": [
        "queued",
        "running",
        "completed",
        "failed",
        "cancelled"
      ]
    }
  }
}
```

## job_stop

Cancel or stop a running or queued background job.

- Required scopes: jobs:control
- Risk: write
- Tool group: jobs

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "jobId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## updates_list

List pending OS/package security updates (and optionally run a live scan).

- Required scopes: monitoring:read
- Risk: read
- Tool group: monitoring

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "refresh": {
      "type": "boolean"
    }
  }
}
```

## logs_search

Search redacted workspace audit and command execution logs.

- Required scopes: monitoring:read
- Risk: read
- Tool group: monitoring

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "query": {
      "type": "string",
      "maxLength": 256
    },
    "deviceIds": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 128
      },
      "maxItems": 10
    },
    "limit": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  }
}
```

## skills_list

List installed Agent Skills in ~/.agents/skills (either on a remote MyShell device via deviceId/token or locally).

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## skills_load

Load an Agent Skill's SKILL.md instructions (or a confined relative file) from ~/.agents/skills.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 80
    },
    "skillName": {
      "type": "string",
      "minLength": 1,
      "maxLength": 80
    },
    "file": {
      "type": "string",
      "minLength": 1,
      "maxLength": 160
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## skills_install

Install or update an Agent Skill in ~/.agents/skills from Markdown content, a file map, or a validated HTTPS/github: source URL.

- Required scopes: files:write
- Risk: write
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "name"
  ],
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 80
    },
    "description": {
      "type": "string",
      "maxLength": 280
    },
    "content": {
      "type": "string"
    },
    "files": {
      "type": "object",
      "additionalProperties": {
        "type": "string"
      }
    },
    "sourceUrl": {
      "type": "string",
      "minLength": 8,
      "maxLength": 1024
    },
    "overwrite": {
      "type": "boolean"
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## skills_uninstall

Remove an installed Agent Skill directory from ~/.agents/skills.

- Required scopes: files:write
- Risk: destructive
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "name"
  ],
  "properties": {
    "name": {
      "type": "string",
      "minLength": 1,
      "maxLength": 80
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## run_command

Run a command on a paired computer and get its output. Off in read-only mode.

- Required scopes: commands:exec
- Risk: write
- Tool group: terminal

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "command"
  ],
  "properties": {
    "command": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4096
    },
    "cwd": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## start_process

Start a program that keeps running on a paired computer, such as a dev server, Python, Node, or ssh session. Off in read-only mode.

- Required scopes: sessions:control
- Risk: write
- Tool group: terminal

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "command"
  ],
  "properties": {
    "command": {
      "type": "string",
      "minLength": 1,
      "maxLength": 4096
    },
    "cwd": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "timeoutMs": {
      "type": "number",
      "minimum": 100,
      "maximum": 15000
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## interact_with_process

Type into a program started on a paired computer and see what it answers. Off in read-only mode.

- Required scopes: sessions:control
- Risk: write
- Tool group: terminal

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "sessionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "pid": {
      "type": "number",
      "minimum": 1
    },
    "input": {
      "type": "string",
      "maxLength": 16384
    },
    "text": {
      "type": "string",
      "maxLength": 16384
    },
    "timeoutMs": {
      "type": "number",
      "minimum": 100,
      "maximum": 15000
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## read_process_output

See what a running program started on a paired computer has printed since you last looked.

- Required scopes: sessions:control
- Risk: read
- Tool group: terminal

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "sessionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "pid": {
      "type": "number",
      "minimum": 1
    },
    "timeoutMs": {
      "type": "number",
      "minimum": 50,
      "maximum": 10000
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## list_sessions

List the programs MyShell started on a paired computer and whether they are still running.

- Required scopes: sessions:control
- Risk: read
- Tool group: terminal

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## force_terminate

Stop a program MyShell started on a paired computer. Off in read-only mode.

- Required scopes: sessions:control
- Risk: destructive
- Tool group: terminal

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "sessionId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "pid": {
      "type": "number",
      "minimum": 1
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## list_processes

Show the programs running on the paired computer, busiest first.

- Required scopes: monitoring:read
- Risk: read
- Tool group: monitoring

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "limit": {
      "type": "number",
      "minimum": 1,
      "maximum": 200
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## read_file

Read a text file from a paired computer.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "path"
  ],
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "offset": {
      "type": "number"
    },
    "length": {
      "type": "number",
      "minimum": 1,
      "maximum": 2000
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## read_multiple_files

Read up to 20 text files in one go on a paired computer.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "paths"
  ],
  "properties": {
    "paths": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 512
      },
      "minItems": 1,
      "maxItems": 20
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## write_file

Create, overwrite, or add to a file on a paired computer. Off in read-only mode.

- Required scopes: files:write
- Risk: write
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "path",
    "content"
  ],
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "content": {
      "type": "string"
    },
    "mode": {
      "type": "string",
      "enum": [
        "rewrite",
        "append"
      ]
    },
    "append": {
      "type": "boolean"
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## edit_block

Replace exact text inside a file on a paired computer. Off in read-only mode.

- Required scopes: files:write
- Risk: write
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "path"
  ],
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "oldText": {
      "type": "string",
      "minLength": 1
    },
    "newText": {
      "type": "string"
    },
    "old_string": {
      "type": "string",
      "minLength": 1
    },
    "new_string": {
      "type": "string"
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## move_file

Move or rename a file or folder on a paired computer. Off in read-only mode.

- Required scopes: files:write
- Risk: write
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "destination"
  ],
  "properties": {
    "source": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "destination": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## create_directory

Create a folder on a paired computer. Off in read-only mode.

- Required scopes: files:write
- Risk: write
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "path"
  ],
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## list_directory

List what is inside a folder on a paired computer, with optional recursive depth up to 10.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "depth": {
      "type": "number",
      "minimum": 1,
      "maximum": 10
    },
    "limit": {
      "type": "number",
      "minimum": 1,
      "maximum": 2000
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## get_file_info

Show a file's size, dates, and permissions on a paired computer.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "path"
  ],
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## download_file

Download a file from any HTTP or HTTPS URL and save it to the paired computer (up to 500 MB). Off in read-only mode.

- Required scopes: files:write
- Risk: write
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "url"
  ],
  "properties": {
    "url": {
      "type": "string",
      "minLength": 8,
      "maxLength": 2048
    },
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "destination": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "maxBytes": {
      "type": "number",
      "minimum": 1,
      "maximum": 524288000
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## open_file

Open a file or URL in the paired computer's default application.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "url": {
      "type": "string",
      "minLength": 8,
      "maxLength": 2048
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## search_files

Quick search by file name or by text inside files on a paired computer.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "pattern": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "query": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## start_search

Start a bigger search in the background with filters on a paired computer.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "pattern"
  ],
  "properties": {
    "path": {
      "type": "string",
      "minLength": 1,
      "maxLength": 512
    },
    "pattern": {
      "type": "string",
      "minLength": 1,
      "maxLength": 256
    },
    "searchType": {
      "type": "string",
      "enum": [
        "files",
        "content",
        "both"
      ]
    },
    "filePattern": {
      "type": "string",
      "maxLength": 128
    },
    "ignoreCase": {
      "type": "boolean"
    },
    "literalSearch": {
      "type": "boolean"
    },
    "maxResults": {
      "type": "number",
      "minimum": 1,
      "maximum": 5000
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## get_more_search_results

Read the next page of results of a search on a paired computer.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "searchId"
  ],
  "properties": {
    "searchId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "offset": {
      "type": "number",
      "minimum": 0
    },
    "length": {
      "type": "number",
      "minimum": 1,
      "maximum": 500
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## stop_search

Stop a search that is still running on a paired computer.

- Required scopes: files:read
- Risk: read
- Tool group: files

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "searchId"
  ],
  "properties": {
    "searchId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    },
    "deviceId": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128
    }
  }
}
```

## list_devices

List the computers paired to your account and whether they are online.

- Required scopes: devices:read
- Risk: read
- Tool group: devices

Input schema:
```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {}
}
```
