import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentRuntimeTool } from '../src/services/AgentRuntime';
import { OllamaAgentRuntime } from '../src/services/OllamaAgentRuntime';

describe('OllamaAgentRuntime.checkHealth', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports ok when Ollama responds successfully', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        expect(url).toBe('http://localhost:11434/api/tags');
        return new Response(JSON.stringify({ models: [] }), { status: 200 });
      }),
    );

    const result = await new OllamaAgentRuntime().checkHealth();

    expect(result).toEqual({ ok: true });
  });

  it('reports not ok, with the status code, when Ollama responds with a failure status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));

    const result = await new OllamaAgentRuntime().checkHealth();

    expect(result.ok).toBe(false);
    expect(result.detail).toContain('500');
  });

  it('reports not ok, with the error message, when the request itself fails (e.g. connection refused)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('fetch failed: ECONNREFUSED');
      }),
    );

    const result = await new OllamaAgentRuntime().checkHealth();

    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/ECONNREFUSED/);
  });

  it('respects OLLAMA_HOST when set', async () => {
    const original = process.env.OLLAMA_HOST;
    process.env.OLLAMA_HOST = 'http://custom-ollama:9999';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        expect(url).toBe('http://custom-ollama:9999/api/tags');
        return new Response('{}', { status: 200 });
      }),
    );

    try {
      await new OllamaAgentRuntime().checkHealth();
    } finally {
      // Assigning `undefined` to a process.env key stores the string "undefined", so put it back properly.
      if (original === undefined) delete process.env.OLLAMA_HOST;
      else process.env.OLLAMA_HOST = original;
    }
  });
});


describe('OllamaAgentRuntime.decide', () => {
  const tools: AgentRuntimeTool[] = [
    { name: 'addComment', description: 'Add a comment', inputSchema: { type: 'object', properties: { body: { type: 'string' } }, required: ['body'] } },
    { name: 'assignTo', description: 'Assign someone', inputSchema: { type: 'object', properties: {}, required: [] } },
  ];
  const opts = { model: 'llama3.1', system: 'You are a triager.', userMessage: 'New bug filed.', tools };

  /** Stubs fetch to answer once with `message` (plus any usage counts) and returns the spy, so a test can inspect the request. */
  function reply(message: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    const spy = vi.fn(async () => new Response(JSON.stringify({ message: { role: 'assistant', ...message }, ...extra }), { status: 200 }));
    vi.stubGlobal('fetch', spy);
    return spy;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('sends the model, both messages and the tools (translated to Ollama\'s function format) to /api/chat without streaming', async () => {
    const spy = reply({ content: 'ok' });
    await new OllamaAgentRuntime().decide(opts);

    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:11434/api/chat');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'llama3.1',
      messages: [{ role: 'system', content: 'You are a triager.' }, { role: 'user', content: 'New bug filed.' }],
      tools: [
        { type: 'function', function: { name: 'addComment', description: 'Add a comment', parameters: tools[0].inputSchema } },
        { type: 'function', function: { name: 'assignTo', description: 'Assign someone', parameters: tools[1].inputSchema } },
      ],
      stream: false,
      options: { num_ctx: 8192 }, // Ollama's own default window is small and drops the oldest text, the instructions, when it overflows
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('uses OLLAMA_HOST, trimmed, and falls back to localhost when it is blank', async () => {
    vi.stubEnv('OLLAMA_HOST', '  http://gpu-box:11434  ');
    const spy = reply({ content: '' });
    await new OllamaAgentRuntime().decide(opts);
    expect((spy.mock.calls[0] as unknown as [string])[0]).toBe('http://gpu-box:11434/api/chat');

    vi.stubEnv('OLLAMA_HOST', '   ');
    const blank = reply({ content: '' });
    await new OllamaAgentRuntime().decide(opts);
    expect((blank.mock.calls[0] as unknown as [string])[0]).toBe('http://localhost:11434/api/chat');
  });

  it('returns the structured tool calls the model made, with its text and token usage', async () => {
    reply(
      { content: 'Commenting now.', tool_calls: [{ function: { name: 'addComment', arguments: { body: 'hi' } } }, { function: { name: 'assignTo', arguments: { userId: 'u1' } } }] },
      { prompt_eval_count: 120, eval_count: 30 },
    );
    const decision = await new OllamaAgentRuntime().decide(opts);
    expect(decision).toEqual({
      toolCalls: [{ name: 'addComment', input: { body: 'hi' } }, { name: 'assignTo', input: { userId: 'u1' } }],
      text: 'Commenting now.',
      tokenUsage: 150,
    });
  });

  it('counts missing usage numbers as zero and tolerates missing content', async () => {
    reply({});
    expect(await new OllamaAgentRuntime().decide(opts)).toEqual({ toolCalls: [], text: '', tokenUsage: 0 });
    reply({ content: 'x' }, { eval_count: 7 });
    expect((await new OllamaAgentRuntime().decide(opts)).tokenUsage).toBe(7);
  });

  it('keeps plain text as the rationale when no tool was called', async () => {
    reply({ content: 'Nothing to do here.' });
    expect(await new OllamaAgentRuntime().decide(opts)).toMatchObject({ toolCalls: [], text: 'Nothing to do here.' });
  });

  describe('models that write the tool call as text instead of using tool_calls', () => {
    const call = JSON.stringify({ name: 'addComment', arguments: { body: 'from text' } });

    it('reads a bare JSON call, and clears the text', async () => {
      reply({ content: call });
      expect(await new OllamaAgentRuntime().decide(opts)).toMatchObject({ toolCalls: [{ name: 'addComment', input: { body: 'from text' } }], text: '' });
    });

    it('reads one wrapped in a fenced code block, with or without the json tag', async () => {
      for (const content of ['```json\n' + call + '\n```', '```\n' + call + '\n```', '  ```json\n' + call + '\n```  ']) {
        reply({ content });
        const decision = await new OllamaAgentRuntime().decide(opts);
        expect(decision.toolCalls).toEqual([{ name: 'addComment', input: { body: 'from text' } }]);
      }
    });

    it('ignores a call to a tool that was not offered this turn', async () => {
      reply({ content: JSON.stringify({ name: 'deleteEverything', arguments: {} }) });
      const decision = await new OllamaAgentRuntime().decide(opts);
      expect(decision.toolCalls).toEqual([]);
      expect(decision.text).toContain('deleteEverything'); // left as the model's text, not acted on
    });

    it('ignores a call embedded in a longer explanation', async () => {
      reply({ content: `I would do this: ${call} but I am not sure.` });
      expect((await new OllamaAgentRuntime().decide(opts)).toolCalls).toEqual([]);
    });

    it('ignores JSON that is not shaped like a call', async () => {
      for (const content of ['{"name": "addComment"}', '{"name": "addComment", "arguments": "text"}', '{"name": "addComment", "arguments": null}', '{"name": 5, "arguments": {}}', '{broken json']) {
        reply({ content });
        expect((await new OllamaAgentRuntime().decide(opts)).toolCalls, content).toEqual([]);
      }
    });

    it('does not second-guess a real tool_calls answer', async () => {
      reply({ content: call, tool_calls: [{ function: { name: 'assignTo', arguments: { userId: 'u1' } } }] });
      const decision = await new OllamaAgentRuntime().decide(opts);
      expect(decision.toolCalls).toEqual([{ name: 'assignTo', input: { userId: 'u1' } }]);
      expect(decision.text).toBe(call);
    });
  });

  describe('failures', () => {
    it('reports an HTTP error with its status and body', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('model not found', { status: 404 })));
      await expect(new OllamaAgentRuntime().decide(opts)).rejects.toThrow('Agent model call failed: Ollama returned 404: model not found');
    });

    it('wraps a network failure so the caller can tell it was the model call', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connect ECONNREFUSED'); }));
      await expect(new OllamaAgentRuntime().decide(opts)).rejects.toThrow('Agent model call failed: connect ECONNREFUSED');
    });

    it('wraps a reply that is not valid JSON', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>oops</html>', { status: 200 })));
      await expect(new OllamaAgentRuntime().decide(opts)).rejects.toThrow(/Agent model call failed/);
    });

    it('wraps non-Error throws too', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw 'string failure'; }));
      await expect(new OllamaAgentRuntime().decide(opts)).rejects.toThrow('Agent model call failed: string failure');
    });
  });
});

describe('OllamaAgentRuntime identity and health details', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('registers as "ollama"', () => {
    expect(new OllamaAgentRuntime().id).toBe('ollama');
  });

  it('describes a non-Error health failure as text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw 'boom'; }));
    expect(await new OllamaAgentRuntime().checkHealth()).toEqual({ ok: false, detail: 'boom' });
  });

  it('gives the liveness check a short timeout of its own', async () => {
    const spy = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', spy);
    await new OllamaAgentRuntime().checkHealth();
    const init = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(init[1].signal).toBeInstanceOf(AbortSignal);
  });
});
