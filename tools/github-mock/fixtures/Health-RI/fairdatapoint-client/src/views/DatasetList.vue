<template>
  <ul>
    <li v-for="dataset in datasets" :key="dataset.uri">{{ dataset.title }}</li>
  </ul>
</template>

<script>
// Lists the datasets of a catalog.
export default {
  name: 'DatasetList',
  props: { datasets: { type: Array, required: true } },
};
</script>
