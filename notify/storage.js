function isCode(error, code) {
  return Number(error?.code) === code;
}

async function download(file) {
  const [data] = await file.download();
  return JSON.parse(data.toString("utf8"));
}

export function createGcsStore(bucket) {
  async function save(key, value, preconditionOpts) {
    await bucket.file(key).save(JSON.stringify(value), {
      contentType: "application/json",
      resumable: false,
      preconditionOpts,
    });
  }

  return {
    async create(key, value) {
      try {
        await save(key, value, { ifGenerationMatch: 0 });
        return true;
      } catch (error) {
        if (isCode(error, 412)) return false;
        throw error;
      }
    },
    put(key, value) {
      return save(key, value);
    },
    async get(key) {
      try {
        return await download(bucket.file(key));
      } catch (error) {
        if (isCode(error, 404)) return null;
        throw error;
      }
    },
    async getVersioned(key) {
      try {
        const [metadata] = await bucket.file(key).getMetadata();
        const version = metadata.generation;
        const value = await download(bucket.file(key, { generation: version }));
        return { value, version };
      } catch (error) {
        if (isCode(error, 404)) return null;
        throw error;
      }
    },
    async remove(key, version) {
      try {
        await bucket.file(key).delete(version === undefined ? {} : { ifGenerationMatch: version });
        return true;
      } catch (error) {
        if (isCode(error, 404) || (version !== undefined && isCode(error, 412))) return false;
        throw error;
      }
    },
    async list(prefix, limit) {
      const keys = [];
      let pageToken;
      do {
        const [files, nextQuery] = await bucket.getFiles({
          prefix, pageToken, maxResults: limit === undefined ? undefined : limit - keys.length, autoPaginate: false,
        });
        keys.push(...files.map((file) => file.name));
        pageToken = nextQuery?.pageToken;
      } while (pageToken && (limit === undefined || keys.length < limit));
      return keys;
    },
  };
}
