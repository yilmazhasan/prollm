//! The files for `--tools` and `--schema`.

use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Map, Value, json};

fn read(path: &str, what: &str) -> Result<Value> {
    let text = fs::read_to_string(path).map_err(|e| match e.kind() {
        ErrorKind::NotFound => anyhow!("cannot read {what} file {path}: no such file"),
        _ => anyhow!("cannot read {what} file {path}: {e}"),
    })?;
    serde_json::from_str(&text).with_context(|| format!("{what} file {path} is not valid JSON"))
}

/// What OpenAI accepts as the name of a tool or schema.
fn is_name(name: &str) -> bool {
    (1..=64).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || "_-".contains(c))
}

/// Accepts a tool or a list of them, bare or as `{ "tools": [...] }`, in OpenAI's format, as
/// plain functions, or in Anthropic's (`input_schema`). The result is in OpenAI's format.
pub fn load_tools(path: &str) -> Result<Vec<Value>> {
    parse_tools(read(path, "tools")?, path)
}

fn parse_tools(data: Value, source: &str) -> Result<Vec<Value>> {
    let list = match data {
        Value::Array(list) => list,
        Value::Object(mut map) => match map.shift_remove("tools") {
            Some(Value::Array(list)) => list,
            Some(other) => {
                map.insert("tools".into(), other);
                vec![Value::Object(map)]
            }
            None => vec![Value::Object(map)],
        },
        _ => Vec::new(),
    };
    if list.is_empty() {
        bail!("{source}: expected a tool or a list of tools");
    }
    let mut seen = HashSet::new();
    let mut tools = Vec::new();
    for (i, entry) in list.iter().enumerate() {
        let place = format!("{source}: tool #{}", i + 1);
        if !entry.is_object() {
            bail!("{place} is not an object");
        }
        match &entry["type"] {
            Value::Null => {}
            Value::String(kind) if matches!(kind.as_str(), "function" | "custom") => {}
            other => bail!("{place}: only function tools are supported, not {other}"),
        }
        let function = if entry["function"].is_object() { &entry["function"] } else { entry };
        let Some(name) = function["name"].as_str().filter(|name| is_name(name)) else {
            bail!("{place}: \"name\" must be 1-64 letters, digits, \"_\" or \"-\"");
        };
        if !seen.insert(name.to_owned()) {
            bail!("{place}: duplicate tool name \"{name}\"");
        }
        let mut tool = Map::new();
        tool.insert("name".into(), json!(name));
        match &function["description"] {
            Value::Null => {}
            Value::String(text) if text.is_empty() => {}
            text @ Value::String(_) => drop(tool.insert("description".into(), text.clone())),
            _ => bail!("{place} ({name}): \"description\" must be a string"),
        }
        let parameters = [&function["parameters"], &function["input_schema"]].into_iter().find(|v| !v.is_null());
        match parameters {
            None => drop(tool.insert("parameters".into(), json!({ "type": "object", "properties": {} }))),
            Some(schema) if schema.is_object() => drop(tool.insert("parameters".into(), schema.clone())),
            Some(_) => bail!("{place} ({name}): \"parameters\" must be a JSON Schema object"),
        }
        if function["strict"].is_boolean() {
            tool.insert("strict".into(), function["strict"].clone());
        }
        tools.push(json!({ "type": "function", "function": tool }));
    }
    Ok(tools)
}

pub fn tool_choice(choice: &str, tools: &[Value]) -> Result<Value> {
    if matches!(choice, "auto" | "none" | "required") {
        return Ok(json!(choice));
    }
    let names: Vec<&str> = tools.iter().filter_map(|t| t["function"]["name"].as_str()).collect();
    if !names.contains(&choice) {
        bail!("--tool-choice must be auto, none, required or a tool name (have: {})", names.join(", "));
    }
    Ok(json!({ "type": "function", "function": { "name": choice } }))
}

/// Accepts a JSON Schema, or OpenAI's `{ "name", "schema", "strict" }` around one. The result is the latter.
pub fn load_schema(path: &str) -> Result<Value> {
    let data = read(path, "schema")?;
    if !data.is_object() {
        bail!("{path}: a JSON Schema must be an object");
    }
    if !data["schema"].is_object() {
        return Ok(json!({ "name": "response", "schema": data }));
    }
    let name =
        if data["name"].is_null() { Some("response") } else { data["name"].as_str().filter(|name| is_name(name)) };
    let Some(name) = name else {
        bail!("{path}: \"name\" must be 1-64 letters, digits, \"_\" or \"-\"");
    };
    let mut format = json!({ "name": name, "schema": data["schema"] });
    if data["strict"].is_boolean() {
        format["strict"] = data["strict"].clone();
    }
    Ok(format)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tools_of_every_format_become_the_same() {
        let schema = json!({ "type": "object", "properties": { "city": { "type": "string" } } });
        let expected = json!([{ "type": "function", "function": { "name": "w", "description": "Weather", "parameters": schema } }]);
        for data in [
            json!({ "name": "w", "description": "Weather", "parameters": schema }),
            json!([{ "name": "w", "description": "Weather", "input_schema": schema }]),
            json!({ "tools": [{ "type": "function", "function": { "name": "w", "description": "Weather", "parameters": schema } }] }),
        ] {
            assert_eq!(json!(parse_tools(data, "t").unwrap()), expected);
        }
        assert_eq!(parse_tools(json!({ "name": "w" }), "t").unwrap()[0]["function"]["parameters"]["type"], "object");
    }

    #[test]
    fn wrong_tools_are_explained() {
        for (data, message) in [
            (json!([]), "expected a tool"),
            (json!(["x"]), "tool #1 is not an object"),
            (json!([{ "name": "a b" }]), "\"name\" must be"),
            (json!([{ "name": "a" }, { "name": "a" }]), "tool #2: duplicate tool name"),
            (json!([{ "type": "web_search", "name": "a" }]), "only function tools"),
            (json!([{ "name": "a", "parameters": 1 }]), "must be a JSON Schema object"),
        ] {
            let error = parse_tools(data, "t.json").unwrap_err().to_string();
            assert!(error.contains(message), "{error}");
        }
        let tools = parse_tools(json!({ "name": "w" }), "t").unwrap();
        assert_eq!(tool_choice("w", &tools).unwrap()["function"]["name"], "w");
        assert!(tool_choice("x", &tools).unwrap_err().to_string().contains("have: w"));
    }
}
