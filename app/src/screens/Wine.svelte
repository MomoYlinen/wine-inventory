<script lang="ts">
  import { back } from '../stores/nav';

  let { id }: { id: string } = $props();
</script>

<h1 data-id={id}>Viini</h1>
<button onclick={back}>Takaisin</button>
