#!/usr/bin/env pwsh
# Copyright (c) 2026 Microsoft Corporation. All rights reserved.
# SPDX-License-Identifier: MIT
#Requires -Version 7.4
<#
.SYNOPSIS
Starts a repository-scoped Copilot CLI session with local FinOps telemetry.
.DESCRIPTION
Exports native Copilot telemetry to a unique, gitignored JSONL file. Content
and identity capture are disabled. No GitHub reporting or billing API is used.
.PARAMETER ConfigureOnly
Sets the current PowerShell process environment without starting Copilot.
Start the intended client from this same terminal afterwards.
.PARAMETER CopilotArguments
Arguments passed literally to the Copilot CLI.
.EXAMPLE
.\tools\hve-finops\Start-HveFinOps.ps1
.EXAMPLE
.\tools\hve-finops\Start-HveFinOps.ps1 -ConfigureOnly
.NOTES
Existing clients must be restarted to inherit the environment. Enterprise
managed settings may override these values. Raw traces contain local paths.
#>
[CmdletBinding()]
param(
    [switch]$ConfigureOnly,

    [ValidateNotNull()]
    [string[]]$CopilotArguments = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

#region Functions
function New-HveCaptureEnvironment {
    <#
    .SYNOPSIS
    Creates an isolated local export destination and its environment settings.
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$RepositoryRoot
    )

    $rawDirectory = Join-Path $RepositoryRoot '.hve-finops\raw'
    $null = New-Item -ItemType Directory -Path $rawDirectory -Force
    $captureName = '{0}-{1}.jsonl' -f [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ'), [Guid]::NewGuid().ToString('N')
    return @{
        COPILOT_OTEL_ENABLED = 'true'
        COPILOT_OTEL_EXPORTER_TYPE = 'file'
        COPILOT_OTEL_FILE_EXPORTER_PATH = Join-Path $rawDirectory $captureName
        OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT = 'NO_CONTENT'
        OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT = 'false'
        COPILOT_OTEL_CAPTURE_CONTENT = 'false'
        COPILOT_OTEL_CAPTURE_IDENTITY = 'false'
        OTEL_TRACES_SAMPLER = 'always_on'
    }
}
#endregion Functions

#region Main Execution
if ($MyInvocation.InvocationName -ne '.') {
    $previousEnvironment = @{}
    try {
        $repositoryRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
        if (-not $ConfigureOnly) {
            $null = Get-Command copilot -ErrorAction Stop
        }
        $captureEnvironment = New-HveCaptureEnvironment -RepositoryRoot $repositoryRoot
        foreach ($name in $captureEnvironment.Keys) {
            $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
            [Environment]::SetEnvironmentVariable($name, $captureEnvironment[$name], 'Process')
        }

        Write-Host "Local telemetry: $($captureEnvironment.COPILOT_OTEL_FILE_EXPORTER_PATH)"
        Write-Host 'Content capture requested off; managed settings may override it. Raw traces can contain local paths.'
        if ($ConfigureOnly) {
            Write-Host 'Environment configured for this terminal. Restart the intended client from here.'
        }
        else {
            Push-Location -LiteralPath $repositoryRoot
            try {
                & copilot @CopilotArguments
                $copilotExitCode = $LASTEXITCODE
            }
            finally {
                Pop-Location
            }
            if (-not (Test-Path -LiteralPath $captureEnvironment.COPILOT_OTEL_FILE_EXPORTER_PATH)) {
                Write-Warning 'No telemetry file was produced. Check client support and managed settings; help/version commands do not start an agent session.'
            }
            exit $copilotExitCode
        }
    }
    catch {
        Write-Error -ErrorAction Continue "HVE capture failed: $($_.Exception.Message)"
        exit 1
    }
    finally {
        if (-not $ConfigureOnly) {
            foreach ($name in $previousEnvironment.Keys) {
                [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
            }
        }
    }
}
#endregion Main Execution

