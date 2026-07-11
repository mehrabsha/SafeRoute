import { ethers } from 'ethers'
import inquirer from 'inquirer'
import fs from 'fs'
import readline from 'readline'

async function main() {
  console.log('SafeRoute - Ethereum Wallet Chain Transfer\n')

  // Network selection (hardcoded to Ethereum)
  console.log('Network: Ethereum (Mainnet)\n')

  // Ask for wallet count
  const { count } = await inquirer.prompt({
    type: 'number',
    name: 'count',
    message: 'How many wallets to add to the path (1-5)?',
    validate: (input) => {
      const num = parseInt(input)
      return num >= 1 && num <= 5
        ? true
        : 'Please enter a number between 1 and 5'
    },
  })

  // Ask for destination wallet
  const { dest } = await inquirer.prompt({
    type: 'input',
    name: 'dest',
    message: 'Enter destination wallet address:',
    validate: (input) =>
      ethers.isAddress(input) ? true : 'Please enter a valid Ethereum address',
  })

  // Set up provider with fallback RPCs
  const providers = [
    new ethers.JsonRpcProvider('https://eth.rpc.blxrbdn.com'),
    new ethers.JsonRpcProvider('https://ethereum-rpc.publicnode.com'),
    new ethers.JsonRpcProvider('https://eth.blockrazor.xyz'),
  ]
  const provider = new ethers.FallbackProvider(providers)

  // Generate wallets
  const wallets = []
  console.log('\nGenerating wallets...')
  for (let i = 0; i < count; i++) {
    const wallet = ethers.Wallet.createRandom().connect(provider)
    wallets.push(wallet)

    // Check initial balance
    try {
      const balance = await provider.getBalance(wallet.address)
      if (balance > 0n) {
        console.log(
          `Wallet ${i + 1} had initial balance: ${ethers.formatEther(
            balance,
          )} ETH`,
        )
      }
    } catch (error) {
      console.log(
        `Error checking balance for wallet ${i + 1}: ${error.message}`,
      )
    }
  }

  // Save wallets to file
  const walletData = wallets.map((w, i) => ({
    index: i + 1,
    address: w.address,
    privateKey: w.privateKey,
  }))
  fs.writeFileSync('wallets.json', JSON.stringify(walletData, null, 2))
  console.log('Wallets saved to wallets.json\n')

  // Display first wallet address
  console.log(`Send ETH to this address: ${wallets[0].address}`)
  console.log('⚠️  WARNING: Send only ETH to this address!\n')

  // Estimate fees
  try {
    const feeData = await provider.getFeeData()
    console.log(
      `FeeData at estimation: gasPrice=${feeData.gasPrice}, maxFeePerGas=${feeData.maxFeePerGas}, maxPriorityFeePerGas=${feeData.maxPriorityFeePerGas}`,
    )
    const gasLimit = 21000n // Standard transfer
    let feePerTx
    if (feeData.maxFeePerGas) {
      // EIP-1559
      feePerTx =
        (feeData.maxFeePerGas + (feeData.maxPriorityFeePerGas || 0n)) * gasLimit
    } else {
      // Legacy
      feePerTx = feeData.gasPrice * gasLimit
    }
    // Add 20% buffer for gas price fluctuations
    feePerTx = (feePerTx * 120n) / 100n
    const totalFee = feePerTx * BigInt(count)

    console.log(
      `Estimated fee per transaction (with buffer): ${ethers.formatEther(
        feePerTx,
      )} ETH`,
    )
    console.log(
      `Total estimated fees for ${count} transactions: ${ethers.formatEther(
        totalFee,
      )} ETH\n`,
    )
  } catch (error) {
    console.log('Error estimating fees:', error.message)
  }

  // Wait for deposit
  console.log('Press "r" to check balance and proceed...')
  let balance = 0n
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false,
  })

  process.stdin.setRawMode(true)
  process.stdin.resume()

  await new Promise((resolve) => {
    process.stdin.on('data', async (key) => {
      if (key.toString() === 'r' || key.toString() === '\r') {
        try {
          balance = await provider.getBalance(wallets[0].address)
          console.log(`\nCurrent balance: ${ethers.formatEther(balance)} ETH`)
          if (balance > 0n) {
            process.stdin.setRawMode(false)
            rl.close()
            resolve()
          } else {
            console.log('Balance is still 0. Press "r" again to check...')
          }
        } catch (error) {
          console.log('Error checking balance:', error.message)
        }
      }
    })
  })

  // Start the chain transfer
  console.log('\nStarting transfer chain...\n')
  let currentWallet = wallets[0]
  let currentBalance = balance

  for (let i = 0; i < count - 1; i++) {
    const nextWallet = wallets[i + 1]
    try {
      // Calculate amount to send (all balance minus estimated fee)
      const feeData = await provider.getFeeData()
      const gasLimit = 21000n
      let estimatedFee
      if (feeData.maxFeePerGas) {
        estimatedFee =
          (feeData.maxFeePerGas + (feeData.maxPriorityFeePerGas || 0n)) *
          gasLimit
      } else {
        estimatedFee = feeData.gasPrice * gasLimit
      }
      // Add 20% buffer
      estimatedFee = (estimatedFee * 120n) / 100n
      const sendAmount = currentBalance - estimatedFee

      if (sendAmount <= 0n) {
        throw new Error('Insufficient balance for transaction')
      }

      console.log(
        `Sending ${ethers.formatEther(sendAmount)} ETH from Wallet ${
          i + 1
        } to Wallet ${i + 2}...`,
      )

      const txOptions = {
        to: nextWallet.address,
        value: sendAmount,
        gasLimit: gasLimit,
      }
      if (feeData.maxFeePerGas) {
        txOptions.maxFeePerGas = feeData.maxFeePerGas
        txOptions.maxPriorityFeePerGas =
          feeData.maxPriorityFeePerGas || 1000000000n // 1 gwei default
      } else {
        txOptions.gasPrice = feeData.gasPrice
      }

      const tx = await currentWallet.sendTransaction(txOptions)

      console.log(`Transaction hash: ${tx.hash}`)
      await tx.wait()
      console.log('✅ Transaction confirmed\n')

      // Update balance for next wallet
      currentBalance = await provider.getBalance(nextWallet.address)
      currentWallet = nextWallet
    } catch (error) {
      console.error(`Error in transfer ${i + 1}: ${error.message}`)
      return
    }
  }

  // Final transfer to destination
  try {
    const feeData = await provider.getFeeData()
    console.log(
      `FeeData at final transfer: gasPrice=${feeData.gasPrice}, maxFeePerGas=${feeData.maxFeePerGas}, maxPriorityFeePerGas=${feeData.maxPriorityFeePerGas}`,
    )
    const gasLimit = 21000n
    let estimatedFee
    if (feeData.maxFeePerGas) {
      estimatedFee =
        (feeData.maxFeePerGas + (feeData.maxPriorityFeePerGas || 0n)) * gasLimit
    } else {
      estimatedFee = feeData.gasPrice * gasLimit
    }
    // Add 20% buffer
    estimatedFee = (estimatedFee * 120n) / 100n
    console.log(
      `Estimated fee (with buffer): ${ethers.formatEther(estimatedFee)} ETH`,
    )
    console.log(`Current balance: ${ethers.formatEther(currentBalance)} ETH`)
    const sendAmount = currentBalance - estimatedFee
    console.log(`Calculated send amount: ${ethers.formatEther(sendAmount)} ETH`)

    if (sendAmount <= 0n) {
      throw new Error('Insufficient balance for final transaction')
    }

    console.log(
      `Sending ${ethers.formatEther(sendAmount)} ETH to destination wallet...`,
    )

    const txOptions = {
      to: dest,
      value: sendAmount,
      gasLimit: gasLimit,
    }
    if (feeData.maxFeePerGas) {
      txOptions.maxFeePerGas = feeData.maxFeePerGas
      txOptions.maxPriorityFeePerGas =
        feeData.maxPriorityFeePerGas || 1000000000n // 1 gwei default
    } else {
      txOptions.gasPrice = feeData.gasPrice
    }

    const tx = await currentWallet.sendTransaction(txOptions)

    console.log(`Final transaction hash: ${tx.hash}`)
    const receipt = await tx.wait()
    console.log(
      `Actual gas used: ${receipt.gasUsed}, effective gas price: ${
        receipt.gasPrice ? ethers.formatEther(receipt.gasPrice) : 'N/A'
      } ETH per gas`,
    )
    console.log('✅ All transfers completed successfully!\n')
    console.log('🎉 SafeRoute transfer chain finished.')
  } catch (error) {
    console.error(`Error in final transfer: ${error.message}`)
  }
}

async function sweep() {
  console.log('SafeRoute - Sweep Wallet Balance\n')

  // Network selection (hardcoded to Ethereum)
  console.log('Network: Ethereum (Mainnet)\n')

  // Ask for the source wallet private key
  const { privateKey } = await inquirer.prompt({
    type: 'input',
    name: 'privateKey',
    message: 'Enter source wallet private key:',
    validate: (input) => {
      try {
        new ethers.Wallet(input.trim())
        return true
      } catch {
        return 'Please enter a valid private key'
      }
    },
  })

  // Ask for destination wallet
  const { dest } = await inquirer.prompt({
    type: 'input',
    name: 'dest',
    message: 'Enter destination wallet address:',
    validate: (input) =>
      ethers.isAddress(input) ? true : 'Please enter a valid Ethereum address',
  })

  // Set up provider with fallback RPCs
  const providers = [
    new ethers.JsonRpcProvider('https://eth.rpc.blxrbdn.com'),
    new ethers.JsonRpcProvider('https://ethereum-rpc.publicnode.com'),
    new ethers.JsonRpcProvider('https://eth.blockrazor.xyz'),
  ]
  const provider = new ethers.FallbackProvider(providers)

  const wallet = new ethers.Wallet(privateKey.trim(), provider)
  console.log(`\nSource wallet address: ${wallet.address}`)

  try {
    // Get current balance
    const currentBalance = await provider.getBalance(wallet.address)
    console.log(`Current balance: ${ethers.formatEther(currentBalance)} ETH`)

    // Estimate fee (same logic as the main action's final transfer)
    const feeData = await provider.getFeeData()
    console.log(
      `FeeData at sweep: gasPrice=${feeData.gasPrice}, maxFeePerGas=${feeData.maxFeePerGas}, maxPriorityFeePerGas=${feeData.maxPriorityFeePerGas}`,
    )
    const gasLimit = 21000n
    let estimatedFee
    if (feeData.maxFeePerGas) {
      estimatedFee =
        (feeData.maxFeePerGas + (feeData.maxPriorityFeePerGas || 0n)) * gasLimit
    } else {
      estimatedFee = feeData.gasPrice * gasLimit
    }
    // Add 20% buffer
    estimatedFee = (estimatedFee * 120n) / 100n
    console.log(
      `Estimated fee (with buffer): ${ethers.formatEther(estimatedFee)} ETH`,
    )

    const sendAmount = currentBalance - estimatedFee
    console.log(`Calculated send amount: ${ethers.formatEther(sendAmount)} ETH`)

    if (sendAmount <= 0n) {
      throw new Error('Insufficient balance for transaction')
    }

    console.log(
      `Sending ${ethers.formatEther(sendAmount)} ETH to destination wallet...`,
    )

    const txOptions = {
      to: dest,
      value: sendAmount,
      gasLimit: gasLimit,
    }
    if (feeData.maxFeePerGas) {
      txOptions.maxFeePerGas = feeData.maxFeePerGas
      txOptions.maxPriorityFeePerGas =
        feeData.maxPriorityFeePerGas || 1000000000n // 1 gwei default
    } else {
      txOptions.gasPrice = feeData.gasPrice
    }

    const tx = await wallet.sendTransaction(txOptions)

    console.log(`Transaction hash: ${tx.hash}`)
    const receipt = await tx.wait()
    console.log(
      `Actual gas used: ${receipt.gasUsed}, effective gas price: ${
        receipt.gasPrice ? ethers.formatEther(receipt.gasPrice) : 'N/A'
      } ETH per gas`,
    )
    console.log('✅ Sweep completed successfully!\n')
    console.log('🎉 SafeRoute sweep finished.')
  } catch (error) {
    console.error(`Error in sweep: ${error.message}`)
  }
}

const command = process.argv[2]
if (command === 'sweep') {
  sweep().catch(console.error)
} else {
  main().catch(console.error)
}
