# MyShell MCP Tool Schemas

Schemas below are emitted from the current built-in toolkit registry. Remote connector schemas are not yet persisted or included.

## util_hash_digest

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

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {}
}
```

## device_metrics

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

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {}
}
```
